use std::{path::Path, sync::Arc};

use bytes::Bytes;
use mind_domain::{Error, Result};
use object_store::{
    ObjectStore, ObjectStoreExt, aws::AmazonS3Builder, local::LocalFileSystem,
    memory::InMemory, path::Path as Key,
};

#[derive(Clone)]
pub struct Blobs(Arc<dyn ObjectStore>);

impl Blobs {
    pub fn filesystem(root: &Path) -> Result<Self> {
        std::fs::create_dir_all(root).map_err(Error::internal)?;

        let fs = LocalFileSystem::new_with_prefix(root).map_err(Error::internal)?;

        Ok(Self(Arc::new(fs)))
    }

    pub fn s3(bucket: &str) -> Result<Self> {
        let s3 = AmazonS3Builder::from_env()
            .with_bucket_name(bucket)
            .build()
            .map_err(Error::internal)?;

        Ok(Self(Arc::new(s3)))
    }

    pub fn memory() -> Self {
        Self(Arc::new(InMemory::new()))
    }

    pub async fn put(&self, id: &str, data: Bytes) -> Result<()> {
        self.0
            .put(&Key::from(id), data.into())
            .await
            .map_err(Error::internal)?;

        Ok(())
    }

    pub async fn get(&self, id: &str) -> Result<Bytes> {
        self.0
            .get(&Key::from(id))
            .await
            .map_err(Error::internal)?
            .bytes()
            .await
            .map_err(Error::internal)
    }

    pub async fn remove(&self, id: &str) -> Result<()> {
        self.0
            .delete(&Key::from(id))
            .await
            .map_err(Error::internal)
    }
}
