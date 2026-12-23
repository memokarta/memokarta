#!/usr/bin/env bash
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

SKIP_E2E=0
E2E_ONLY=0
NO_BUILD=0
STRICT=0
BASE_REF=""
E2E_ARGS=()

usage() {
  cat <<'EOF'
Usage: verify_ci.sh [options] [-- <playwright args...>]

Mirrors .github/workflows/check.yml locally.

Options:
  --skip-e2e        Run web, rust-lint, rust-build, and rust-test without Playwright E2E
  --e2e-only        Build server + web bundle (unless --no-build) and run Playwright E2E only
  --no-build        With --e2e-only, reuse existing mind-server and frontend/dist
  --strict          Fail if optional CI tools (cargo-audit, cargo-nextest) are not installed
  --base <ref>      Git ref to check `buf breaking` against (default: origin/main or main)
  -h, --help        Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-e2e) SKIP_E2E=1; shift ;;
    --e2e-only) E2E_ONLY=1; shift ;;
    --no-build) NO_BUILD=1; shift ;;
    --strict) STRICT=1; shift ;;
    --base) BASE_REF="${2:?--base requires a git ref}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    --) shift; E2E_ARGS+=("$@"); break ;;
    *)
      if [[ "$E2E_ONLY" -eq 1 ]]; then
        E2E_ARGS+=("$1")
        shift
      else
        echo "Unknown option: $1" >&2
        usage >&2
        exit 2
      fi
      ;;
  esac
done

step() {
  printf '\n\033[1;34m==> %s\033[0m\n' "$1"
}

warn() {
  printf '\033[1;33m[warn]\033[0m %s\n' "$1" >&2
}

ensure_node_modules() {
  if [[ ! -d node_modules || ! -d frontend/node_modules ]]; then
    step "Install workspace web dependencies"
    pnpm install --frozen-lockfile
  fi
}

run_web() {
  ensure_node_modules

  local base="$BASE_REF"
  if [[ -z "$base" ]]; then
    if git rev-parse --verify origin/main >/dev/null 2>&1; then
      base="$(git merge-base HEAD origin/main)"
    elif git rev-parse --verify main >/dev/null 2>&1; then
      base="$(git merge-base HEAD main)"
    fi
  fi

  if [[ -n "$base" ]] && git cat-file -e "$base:buf.yaml" 2>/dev/null; then
    step "web: buf breaking against ${base:0:12}"
    pnpm exec buf breaking --against ".git#ref=$base"
  fi

  step "web: proto lint, codegen, and vitest"
  pnpm lint:proto
  pnpm generate
  pnpm --filter @mind/web exec vitest run

  step "web: audit, typecheck, eslint, and production build"
  local pids=()
  pnpm audit & pids+=($!)
  pnpm --filter @mind/web exec tsc --noEmit & pids+=($!)
  pnpm --filter @mind/web exec eslint . & pids+=($!)
  pnpm --filter @mind/web exec vite build & pids+=($!)

  local status=0
  for pid in "${pids[@]}"; do
    wait "$pid" || status=1
  done
  return "$status"
}

run_rust_lint() {
  step "rust-lint: rustfmt, clippy, and cargo audit"
  (
    cd backend
    cargo fmt --all --check
    cargo clippy --locked --all-targets -- -D warnings
    if command -v cargo-audit >/dev/null 2>&1; then
      cargo audit
    elif [[ "$STRICT" -eq 1 ]]; then
      echo "cargo-audit is not installed (--strict enabled)" >&2
      exit 1
    else
      warn "cargo-audit not installed; skipping Rust vulnerability audit (install with: cargo install cargo-audit)"
    fi
  )
}

run_rust_build() {
  step "rust-build: mind-server"
  (cd backend && cargo build --locked -p mind-server)
}

run_rust_test() {
  step "rust-test: workspace tests"
  (
    cd backend
    if command -v cargo-nextest >/dev/null 2>&1; then
      if [[ -n "${MIND_TEST_POSTGRES:-}" ]]; then
        cargo nextest run --locked --workspace --run-ignored all
      else
        warn "MIND_TEST_POSTGRES is unset; skipping Postgres-only Rust contract tests"
        cargo nextest run --locked --workspace
      fi
    elif [[ "$STRICT" -eq 1 ]]; then
      echo "cargo-nextest is not installed (--strict enabled)" >&2
      exit 1
    else
      if [[ -n "${MIND_TEST_POSTGRES:-}" ]]; then
        cargo test --locked --workspace -- --include-ignored
      else
        warn "MIND_TEST_POSTGRES is unset; skipping Postgres-only Rust contract tests"
        cargo test --locked --workspace
      fi
    fi
  )
}

run_e2e() {
  ensure_node_modules
  if [[ "$NO_BUILD" -eq 0 && "$E2E_ONLY" -eq 1 ]]; then
    run_rust_build
    step "web: generate and build frontend/dist for E2E"
    pnpm generate
    pnpm --filter @mind/web exec vite build
  fi

  if [[ ! -x backend/target/debug/mind-server ]]; then
    echo "Missing backend/target/debug/mind-server; run without --no-build" >&2
    exit 1
  fi
  if [[ ! -d frontend/dist ]]; then
    echo "Missing frontend/dist; run without --no-build" >&2
    exit 1
  fi

  step "e2e-sqlite: Playwright"
  MIND_TEST_POSTGRES='' pnpm --dir frontend exec playwright test "${E2E_ARGS[@]}"

  if [[ -n "${MIND_TEST_POSTGRES:-}" && "${MIND_TEST_POSTGRES}" == *"{worker}"* ]]; then
    step "e2e-postgres: Playwright"
    pnpm --dir frontend exec playwright test "${E2E_ARGS[@]}"
  fi
}

if [[ "$E2E_ONLY" -eq 1 ]]; then
  run_e2e
else
  run_web
  run_rust_lint
  run_rust_build
  run_rust_test
  if [[ "$SKIP_E2E" -eq 0 ]]; then
    run_e2e
  fi
fi

printf '\n\033[1;32m✓ Local CI verification passed.\033[0m\n'
