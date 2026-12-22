mod blobs;
mod oauth;
mod work;
pub use blobs::Blobs;
mod accounts;
mod assets;
mod grants;
mod items;
mod organizations;

use mind_domain::{Error, Result};
use sqlx::{Any, AnyPool, Transaction, any::AnyPoolOptions};

#[derive(Clone)]
pub struct Database {
    pool: AnyPool,
    sqlite: bool,
}

pub struct Store {
    tx: Transaction<'static, Any>,
    sqlite: bool,
}

impl Database {
    pub async fn connect(url: &str) -> Result<Self> {
        sqlx::any::install_default_drivers();

        let sqlite = url.starts_with("sqlite:");
        let pool = AnyPoolOptions::new()
            .max_connections(if sqlite { 1 } else { 12 })
            .connect(url)
            .await
            .db()?;

        sqlx::migrate!("../../migrations/common")
            .run(&pool)
            .await
            .map_err(Error::internal)?;

        let mut dialect = if sqlite {
            sqlx::migrate!("../../migrations/sqlite")
        } else {
            sqlx::migrate!("../../migrations/postgres")
        };

        dialect
            .dangerous_set_table_name("_mind_dialect_migrations")
            .run(&pool)
            .await
            .map_err(Error::internal)?;

        Ok(Self { pool, sqlite })
    }

    pub async fn begin(&self) -> Result<Store> {
        let tx = self.pool.begin().await.db()?;

        Ok(Store { tx, sqlite: self.sqlite })
    }

    pub async fn health(&self) -> Result<()> {
        sqlx::query("SELECT 1")
            .execute(&self.pool)
            .await
            .db()?;

        Ok(())
    }
}

impl Store {
    pub async fn commit(self) -> Result<()> {
        self.tx.commit().await.db()
    }

    // Serialize writes per workspace before checking grants and reading live state.
    pub async fn lock_workspace(&mut self, workspace: &str) -> Result<()> {
        if !self.sqlite {
            sqlx::query("SELECT id FROM workspaces WHERE id = $1 FOR UPDATE")
                .bind(workspace)
                .fetch_one(&mut *self.tx)
                .await
                .db()?;
        }

        Ok(())
    }
}

trait DbResult<T> {
    fn db(self) -> Result<T>;
}

impl<T> DbResult<T> for sqlx::Result<T> {
    fn db(self) -> Result<T> {
        self.map_err(|error| match error {
            sqlx::Error::RowNotFound => Error::NotFound,
            sqlx::Error::Database(ref cause) if cause.is_unique_violation() => {
                Error::Conflict("This record already exists")
            }
            error => Error::internal(error),
        })
    }
}

fn encode(value: &impl serde::Serialize) -> Result<String> {
    serde_json::to_string(value).map_err(Error::internal)
}

fn decode<T: serde::de::DeserializeOwned>(value: &str) -> Result<T> {
    serde_json::from_str(value).map_err(Error::internal)
}
