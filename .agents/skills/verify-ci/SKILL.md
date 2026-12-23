---
name: verify-ci
description: >-
  Run the full MemoKarta CI/CD verification pipeline locally (Protobuf breaking checks,
  web lint/type/unit/build/audit, Rust fmt/clippy/audit/tests/build, and Playwright E2E
  against the built server and web bundle) before pushing or opening a PR. Use when the
  user asks to verify changes like CI, run pre-push or pre-PR checks, or debug CI failures.
---

# Verify CI Locally

Mirrors [.github/workflows/check.yml](../../../.github/workflows/check.yml) locally so
issues—especially Playwright E2E regressions, Protobuf breaking changes, and `pnpm audit`
failures that `just check` does not cover—are caught before pushing.

## Quick Start

Run the full CI-equivalent suite from the repository root:

```bash
.agents/skills/verify-ci/scripts/verify_ci.sh
```

## Common Modes

- **Full CI mirror (default before push/PR):**
  ```bash
  .agents/skills/verify-ci/scripts/verify_ci.sh
  ```
- **Fast feedback without Playwright E2E:**
  ```bash
  .agents/skills/verify-ci/scripts/verify_ci.sh --skip-e2e
  ```
- **Targeted E2E run (rebuilds `mind-server` and `frontend/dist` first, then passes extra args to Playwright):**
  ```bash
  .agents/skills/verify-ci/scripts/verify_ci.sh --e2e-only tests/mcp.e2e.ts
  .agents/skills/verify-ci/scripts/verify_ci.sh --e2e-only --shard=2/3
  ```
- **Skip rebuild when iterating on Playwright tests only:**
  ```bash
  .agents/skills/verify-ci/scripts/verify_ci.sh --e2e-only --no-build tests/mcp.e2e.ts -g "OAuth"
  ```
- **Include PostgreSQL contract & E2E tests:**
  Set `MIND_TEST_POSTGRES` (e.g., `postgres://mind:local_test@127.0.0.1:5432/mind_test` for
  Rust tests or with `{worker}` for Playwright E2E) and run the script.
- **Strict mode (fail if optional tools like `cargo-audit` are missing):**
  ```bash
  .agents/skills/verify-ci/scripts/verify_ci.sh --strict
  ```

## What Each Stage Mirrors

| CI job (`check.yml`) | Local check in `verify_ci.sh` |
|---|---|
| `web` | `pnpm install --frozen-lockfile` (when `node_modules` missing), `buf breaking` against `origin/main`, `pnpm lint:proto`, `pnpm generate`, `vitest run`, `pnpm audit`, `tsc --noEmit`, `eslint .`, `vite build` |
| `rust-lint` | `cargo fmt --all --check`, `cargo clippy --locked --all-targets -- -D warnings`, `cargo audit` (if installed) |
| `rust-build` | `cargo build --locked -p mind-server` |
| `rust-test` | `cargo nextest run` (or `cargo test`) `--locked --workspace` (+ `--run-ignored all` when `MIND_TEST_POSTGRES` is set) |
| `e2e-sqlite` | `MIND_TEST_POSTGRES='' pnpm --dir frontend exec playwright test` against `backend/target/debug/mind-server` and `frontend/dist` |
| `e2e-postgres` | `pnpm --dir frontend exec playwright test` when `MIND_TEST_POSTGRES` contains `{worker}` |

## Rules for Agents

1. **Always run the full script (including E2E)** before declaring PR-ready or pushing changes that touch `backend/`, `frontend/`, or `proto/`. Do not stop at `just check` alone—`just check` does not run `buf breaking`, `pnpm audit`, `vite build`, or Playwright E2E.
2. **Never run Playwright against a stale build**: `verify_ci.sh` rebuilds `mind-server` and `frontend/dist` before Playwright unless `--no-build` is explicitly passed.
3. **Inspect failures immediately**: on E2E failure, read the generated `frontend/test-results/**/error-context.md` to diagnose exact DOM/viewport/timing issues.
4. **Keep `git status` clean**: `pnpm generate` and `test-results/` are gitignored, but check `git status` after running to ensure no untracked files remain.
