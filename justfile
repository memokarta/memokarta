default:
    @just --list

# Install web dependencies, enable git hooks, and generate the typed Connect client.
setup:
    git config core.hooksPath .githooks
    pnpm install --frozen-lockfile
    pnpm generate

# Build both parts and serve them together on the loopback interface.
local: build
    cd backend && MIND_LOCAL_AUTH=true cargo run --locked --package mind-server

# Compile the server and production web bundle.
build:
    cd backend && cargo build --locked --package mind-server
    pnpm build

# Run format, lint, type, and unit checks.
check:
    cd backend && cargo fmt --all --check
    cd backend && cargo clippy --locked --all-targets -- -D warnings
    cd backend && cargo test --locked --workspace
    pnpm check

# Include the database contract tests with an isolated Postgres test database.
postgres:
    test -n "$MIND_TEST_POSTGRES"
    cd backend && cargo nextest run --locked --workspace --run-ignored all

# Exercise the compiled application in Chromium.
e2e: build
    pnpm --dir frontend exec playwright test

# Run dependency audits.
audit:
    cd backend && cargo audit
    pnpm audit

# Build the deployable container.
image:
    docker build --file deploy/docker/Dockerfile --tag mind:local .
