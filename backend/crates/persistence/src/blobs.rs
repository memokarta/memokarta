use std::{
    collections::{BTreeMap, HashMap},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

use bytes::Bytes;
use mind_domain::{Error, Result};
use object_store::{
    ObjectStore, ObjectStoreExt, aws::AmazonS3Builder, local::LocalFileSystem,
    memory::InMemory, path::Path as Key,
};
use tokio::sync::OnceCell;

pub const DEFAULT_CACHE_BYTES: usize = 128 * 1024 * 1024;

#[derive(Clone)]
pub struct Blobs {
    store: Arc<dyn ObjectStore>,
    cache: Option<Arc<BlobCache>>,
    preview_dir: Option<PathBuf>,
}

struct BlobCache {
    max_bytes: usize,
    state: Mutex<CacheState>,
}

#[derive(Default)]
struct CacheState {
    used_bytes: usize,
    tick: u64,
    entries: HashMap<String, CacheEntry>,
    order: BTreeMap<u64, String>,
    inflight: HashMap<String, Arc<OnceCell<Bytes>>>,
}

struct CacheEntry {
    data: Bytes,
    tick: u64,
}

impl CacheState {
    fn get(&mut self, id: &str) -> Option<Bytes> {
        let entry = self.entries.get_mut(id)?;
        self.order.remove(&entry.tick);
        self.tick += 1;
        entry.tick = self.tick;
        self.order.insert(entry.tick, id.to_owned());

        Some(entry.data.clone())
    }

    fn insert(&mut self, max_bytes: usize, id: &str, data: Bytes) {
        self.remove_entry(id);

        if data.len() > max_bytes {
            return;
        }

        while self.used_bytes + data.len() > max_bytes {
            let Some((_, oldest)) = self.order.pop_first() else {
                break;
            };

            if let Some(evicted) = self.entries.remove(&oldest) {
                self.used_bytes -= evicted.data.len();
            }
        }

        self.tick += 1;
        self.used_bytes += data.len();
        self.order.insert(self.tick, id.to_owned());
        self.entries.insert(
            id.to_owned(),
            CacheEntry { data, tick: self.tick },
        );
    }

    fn remove_entry(&mut self, id: &str) {
        if let Some(removed) = self.entries.remove(id) {
            self.order.remove(&removed.tick);
            self.used_bytes -= removed.data.len();
        }
    }
}

impl Blobs {
    fn from_store(store: Arc<dyn ObjectStore>) -> Self {
        Self {
            store,
            cache: None,
            preview_dir: None,
        }
    }

    pub fn filesystem(root: &Path) -> Result<Self> {
        std::fs::create_dir_all(root).map_err(Error::internal)?;

        let fs = LocalFileSystem::new_with_prefix(root).map_err(Error::internal)?;

        let mut blobs = Self::from_store(Arc::new(fs));
        blobs.preview_dir = Some(root.join("previews"));

        Ok(blobs)
    }

    pub fn s3(bucket: &str) -> Result<Self> {
        let s3 = AmazonS3Builder::from_env()
            .with_bucket_name(bucket)
            .build()
            .map_err(Error::internal)?;

        Ok(Self::from_store(Arc::new(s3)))
    }

    pub fn memory() -> Self {
        Self::from_store(Arc::new(InMemory::new()))
    }

    pub fn with_cache(mut self, max_bytes: usize) -> Self {
        self.cache = (max_bytes > 0).then(|| {
            Arc::new(BlobCache {
                max_bytes,
                state: Mutex::new(CacheState::default()),
            })
        });

        self
    }

    pub async fn previews(&self, ids: Vec<String>) -> HashMap<String, Vec<u8>> {
        let Some(dir) = self.preview_dir.clone() else {
            return HashMap::new();
        };

        tokio::task::spawn_blocking(move || {
            let mut previews = HashMap::new();

            if !dir.is_dir() {
                return previews;
            }

            let mut remaining: usize = 2 * 1024 * 1024;

            for id in ids {
                if remaining == 0 {
                    break;
                }

                if previews.contains_key(&id) || mind_domain::check_id(&id).is_err() {
                    continue;
                }

                let path = dir.join(format!("{id}.jpg"));

                if let Ok(meta) = path.symlink_metadata()
                    && meta.is_file()
                    && meta.len() <= remaining.min(64 * 1024) as u64
                    && let Ok(data) = std::fs::read(path)
                    && data.len() <= remaining.min(64 * 1024)
                    && data.starts_with(&[0xff, 0xd8, 0xff])
                {
                    remaining -= data.len();
                    previews.insert(id, data);
                }
            }

            previews
        })
        .await
        .unwrap_or_default()
    }

    pub async fn put(&self, id: &str, data: Bytes) -> Result<()> {
        self.store
            .put(
                &Key::from(id),
                data.clone().into(),
            )
            .await
            .map_err(Error::internal)?;

        if let Some(cache) = &self.cache {
            let mut state = cache
                .state
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            state.inflight.remove(id);
            state.insert(cache.max_bytes, id, data);
        }

        Ok(())
    }

    pub async fn get(&self, id: &str) -> Result<Bytes> {
        let Some(cache) = &self.cache else {
            return self.fetch(id).await;
        };

        let cell = {
            let mut state = cache
                .state
                .lock()
                .unwrap_or_else(|e| e.into_inner());

            if let Some(bytes) = state.get(id) {
                return Ok(bytes);
            }

            state
                .inflight
                .entry(id.to_owned())
                .or_insert_with(|| Arc::new(OnceCell::new()))
                .clone()
        };

        let result = cell
            .get_or_try_init(|| self.fetch(id))
            .await
            .cloned();

        let mut state = cache
            .state
            .lock()
            .unwrap_or_else(|e| e.into_inner());

        if state
            .inflight
            .get(id)
            .is_some_and(|current| Arc::ptr_eq(current, &cell))
        {
            state.inflight.remove(id);

            if let Ok(bytes) = &result {
                state.insert(
                    cache.max_bytes,
                    id,
                    bytes.clone(),
                );
            }
        }

        result
    }

    pub async fn remove(&self, id: &str) -> Result<()> {
        if let Some(cache) = &self.cache {
            let mut state = cache
                .state
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            state.inflight.remove(id);
            state.remove_entry(id);
        }

        self.store
            .delete(&Key::from(id))
            .await
            .map_err(Error::internal)?;

        if let Some(dir) = &self.preview_dir
            && mind_domain::check_id(id).is_ok()
            && let Err(error) = tokio::fs::remove_file(dir.join(format!("{id}.jpg"))).await
            && error.kind() != std::io::ErrorKind::NotFound
        {
            return Err(Error::internal(error));
        }

        Ok(())
    }

    async fn fetch(&self, id: &str) -> Result<Bytes> {
        self.store
            .get(&Key::from(id))
            .await
            .map_err(Error::internal)?
            .bytes()
            .await
            .map_err(Error::internal)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn cache_serves_put_and_get_without_repeating_store_reads() {
        let blobs = Blobs::memory().with_cache(1024);

        blobs
            .put(
                "a",
                Bytes::from_static(b"hello"),
            )
            .await
            .unwrap();
        // Remove directly from the backing store to prove `get` hits the cache.
        blobs
            .store
            .delete(&Key::from("a"))
            .await
            .unwrap();
        assert_eq!(
            blobs.get("a").await.unwrap(),
            Bytes::from_static(b"hello")
        );

        // Seed directly into the backing store to test cold get + cache fill.
        blobs
            .store
            .put(
                &Key::from("b"),
                Bytes::from_static(b"world").into(),
            )
            .await
            .unwrap();
        assert_eq!(
            blobs.get("b").await.unwrap(),
            Bytes::from_static(b"world")
        );

        blobs
            .store
            .delete(&Key::from("b"))
            .await
            .unwrap();
        assert_eq!(
            blobs.get("b").await.unwrap(),
            Bytes::from_static(b"world")
        );
    }

    #[tokio::test]
    async fn cache_evicts_least_recently_used_and_invalidates_on_remove() {
        let blobs = Blobs::memory().with_cache(10);

        blobs
            .put(
                "a",
                Bytes::from_static(b"12345"),
            )
            .await
            .unwrap();
        blobs
            .put(
                "b",
                Bytes::from_static(b"67890"),
            )
            .await
            .unwrap();

        // Touch "a" so "b" becomes least recently used.
        assert_eq!(
            blobs.get("a").await.unwrap(),
            Bytes::from_static(b"12345")
        );

        // Inserting "c" (5 bytes) must evict "b", keeping "a" and "c".
        blobs
            .put(
                "c",
                Bytes::from_static(b"abcde"),
            )
            .await
            .unwrap();

        // Delete all three from the backing store so only cached entries remain readable.
        blobs
            .store
            .delete(&Key::from("a"))
            .await
            .unwrap();
        blobs
            .store
            .delete(&Key::from("b"))
            .await
            .unwrap();
        blobs
            .store
            .delete(&Key::from("c"))
            .await
            .unwrap();

        assert_eq!(
            blobs.get("a").await.unwrap(),
            Bytes::from_static(b"12345")
        );
        assert_eq!(
            blobs.get("c").await.unwrap(),
            Bytes::from_static(b"abcde")
        );
        assert!(blobs.get("b").await.is_err());

        blobs.remove("a").await.ok();
        assert!(blobs.get("a").await.is_err());
    }

    #[tokio::test]
    async fn oversized_blob_bypasses_cache() {
        let blobs = Blobs::memory().with_cache(4);

        blobs
            .put(
                "big",
                Bytes::from_static(b"12345678"),
            )
            .await
            .unwrap();
        assert_eq!(
            blobs.get("big").await.unwrap(),
            Bytes::from_static(b"12345678")
        );

        blobs
            .store
            .delete(&Key::from("big"))
            .await
            .unwrap();
        assert!(blobs.get("big").await.is_err());
    }
}
