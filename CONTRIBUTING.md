# Contributing to MemoKarta

[Overview](README.md) · [Architecture](ARCHITECTURE.md) · [Product guide](docs/PRODUCT.md)

Thanks for your interest in contributing to MemoKarta.

## Before you start

- For bug fixes, test improvements, and documentation updates, you can open a
  pull request directly.
- For new features, UI workflows, or architectural changes, open an issue first
  to discuss the design and make sure it fits the product direction.
- Read [ARCHITECTURE.md](ARCHITECTURE.md) and [docs/PRODUCT.md](docs/PRODUCT.md)
  to understand the crate boundaries, collaboration model, and UX conventions.

## Local setup

You need Rust 1.99, Node.js 24, pnpm 10.28, `just`, and a native C toolchain
with CMake.

```sh
just setup
```

- `just local` builds the backend and frontend and serves them together at
  `http://127.0.0.1:8080` with local development accounts enabled.
- `pnpm dev` runs the Vite dev server alongside an auto-reloading backend for
  faster frontend and backend iteration.

## Verification

Run the checks that match CI before opening a pull request:

```sh
just check
```

This runs `cargo fmt --check`, `cargo clippy -- -D warnings`, Rust unit and
integration tests, `buf lint`, code generation, TypeScript type checking,
ESLint, and Vitest.

Additional suites:

- **PostgreSQL contracts:** Install `cargo-nextest`, point `MIND_TEST_POSTGRES`
  at a disposable PostgreSQL database, and run `just postgres`.
- **End-to-end tests:** Install Chromium once with
  `pnpm --dir frontend exec playwright install --only-shell chromium`, then run
  `just e2e` (uses SQLite by default, or PostgreSQL when `MIND_TEST_POSTGRES`
  is set).
- **Protobuf changes:** Edit schemas under `proto/` and regenerate bindings with
  `pnpm generate`. Pull requests are checked for breaking changes with
  `buf breaking`.

## Pull request guidelines

- Keep pull requests focused on one logical change.
- Add or update tests (Rust, Vitest, or Playwright) for behavior changes.
- Avoid committing generated files (`frontend/src/gen/`), `.env`, or local
  SQLite/upload data.

## License

By contributing to MemoKarta, you agree that your contributions will be licensed
under the [GNU Affero General Public License v3.0](LICENSE).
