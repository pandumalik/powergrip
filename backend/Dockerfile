FROM rust:1.100-slim-bookworm AS builder

WORKDIR /app

# Pre-compile dependencies to maximize Docker layer caching
COPY Cargo.toml Cargo.lock ./
RUN mkdir -p src \
    && echo "fn main() {}" > src/main.rs \
    && cargo build --release --locked \
    && rm -rf src target/release/deps/powergrip_backend* target/release/powergrip-backend*

# Copy migrations (embedded at compile time via sqlx::migrate!) and application source
COPY migrations ./migrations
COPY src ./src

RUN touch src/main.rs \
    && cargo build --release --locked \
    && strip /app/target/release/powergrip-backend

FROM debian:bookworm-slim AS runtime

LABEL org.opencontainers.image.title="powergrip-backend" \
      org.opencontainers.image.description="PowerGrip MSP & Privileged Access Governance Rust API" \
      org.opencontainers.image.source="https://github.com/powergrip/powergrip"

# Debian removes old package versions, so pinning them would break later builds.
# hadolint ignore=DL3008
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 --system powergrip \
    && useradd --uid 10001 --gid 10001 --system --home-dir /nonexistent --shell /usr/sbin/nologin powergrip

WORKDIR /app

COPY --from=builder --chown=10001:10001 --chmod=0555 /app/target/release/powergrip-backend /app/powergrip-backend

USER 10001:10001

EXPOSE 4000

ENV PORT=4000 \
    HOST=0.0.0.0 \
    RUST_LOG=powergrip_backend=info,tower_http=info,sqlx=warn

HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT:-4000}/health" > /dev/null || exit 1

ENTRYPOINT ["/app/powergrip-backend"]
