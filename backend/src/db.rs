use sqlx::postgres::PgPoolOptions;
use sqlx::PgPool;
use std::time::Duration;

const CONNECT_ATTEMPTS: u32 = 10;

/// Connects to PostgreSQL, retrying for ~30 s so the backend can start alongside the database.
pub async fn connect_with_retry(
    database_url: &str,
    display_host: &str,
    max_connections: u32,
) -> Result<PgPool, sqlx::Error> {
    let mut attempt = 1;
    loop {
        let result = PgPoolOptions::new()
            .max_connections(max_connections)
            .min_connections(2)
            .acquire_timeout(Duration::from_secs(5))
            .idle_timeout(Duration::from_secs(600))
            .max_lifetime(Duration::from_secs(1800))
            .test_before_acquire(true)
            .connect(database_url)
            .await;

        match result {
            Ok(pool) => {
                tracing::info!("Connected to PostgreSQL at {}", display_host);
                return Ok(pool);
            }
            Err(err) if attempt < CONNECT_ATTEMPTS => {
                tracing::warn!(
                    "PostgreSQL at {} not ready (attempt {}/{}): {}",
                    display_host,
                    attempt,
                    CONNECT_ATTEMPTS,
                    err
                );
                attempt += 1;
                tokio::time::sleep(Duration::from_secs(3)).await;
            }
            Err(err) => return Err(err),
        }
    }
}
