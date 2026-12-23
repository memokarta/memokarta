FROM node:24-bookworm-slim AS web
WORKDIR /src
RUN npm install --global pnpm@10.28.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml buf.yaml buf.gen.yaml ./
COPY frontend/package.json frontend/
RUN pnpm install --frozen-lockfile
COPY assets assets/
COPY frontend frontend/
COPY proto proto/
RUN pnpm build

FROM rust:1.99-bookworm AS backend-deps
WORKDIR /src/backend
COPY backend/Cargo.toml backend/Cargo.lock ./
COPY backend/crates/application/Cargo.toml crates/application/
COPY backend/crates/collaboration/Cargo.toml crates/collaboration/
COPY backend/crates/domain/Cargo.toml crates/domain/
COPY backend/crates/http/Cargo.toml crates/http/
COPY backend/crates/mcp/Cargo.toml crates/mcp/
COPY backend/crates/persistence/Cargo.toml crates/persistence/
COPY backend/crates/render/Cargo.toml crates/render/
COPY backend/crates/rpc/Cargo.toml crates/rpc/
COPY backend/crates/server/Cargo.toml crates/server/
RUN for dir in crates/*; do \
      mkdir -p "$dir/src"; \
      if [ "$dir" = "crates/server" ]; then \
        printf 'fn main() {}\n' > "$dir/src/main.rs"; \
      else \
        printf '' > "$dir/src/lib.rs"; \
      fi; \
    done \
    && printf 'fn main() {}\n' > crates/rpc/build.rs \
    && cargo build --locked --release --package mind-server \
    && rm -rf crates/*/src crates/rpc/build.rs \
              target/release/mind-server target/release/mind-server.d \
              target/release/deps/mind_* target/release/deps/libmind_* \
              target/release/build/mind-* \
              target/release/.fingerprint/mind-*

FROM backend-deps AS backend
COPY backend/crates crates/
COPY backend/migrations migrations/
COPY proto /src/proto/
RUN cargo build --locked --release --offline --package mind-server \
    && cp target/release/mind-server /usr/local/bin/mind-server

FROM debian:bookworm-slim AS server
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o 10001 -g 10001 /data
WORKDIR /app
COPY --from=backend /usr/local/bin/mind-server /app/
ENV MIND_ENV=production \
    MIND_BIND=0.0.0.0:8080 \
    MIND_WEB_ROOT=/app/web \
    MIND_ASSET_DIR=/data
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=20s --timeout=5s --start-period=30s --start-interval=1s --retries=3 CMD curl --fail --silent http://127.0.0.1:8080/health || exit 1
ENTRYPOINT ["/app/mind-server"]

FROM server AS bundled
COPY --from=web /src/frontend/dist /app/web/
