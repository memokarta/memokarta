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

FROM rust:1.99-bookworm AS backend
WORKDIR /src/backend
COPY backend/Cargo.toml backend/Cargo.lock ./
COPY backend/crates crates/
COPY backend/migrations migrations/
COPY proto /src/proto/
RUN --mount=type=cache,target=/src/backend/target \
    --mount=type=cache,target=/usr/local/cargo/registry \
    cargo build --locked --release --jobs 6 --package mind-server \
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
HEALTHCHECK --interval=20s --timeout=5s --retries=3 CMD curl --fail --silent http://127.0.0.1:8080/health || exit 1
ENTRYPOINT ["/app/mind-server"]

FROM server AS bundled
COPY --from=web /src/frontend/dist /app/web/
