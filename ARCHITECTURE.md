# MIND architecture

[Overview](README.md) · [Content and collaboration](docs/COLLABORATION.md) · [Access](docs/ACCESS.md) · [MCP](docs/MCP.md)

MIND is a server-backed web application. A single Rust binary serves the API,
collaboration sessions, and MCP endpoint. A modular monolith keeps permission
checks, live edits, and durable writes close together while those behaviors
are evolving. The browser and external agents use the same application rules.

## System boundaries

```text
React browser                                  External agent host
  | ConnectRPC        | WebSocket                    | MCP over HTTP
  v                   v                              v
Connect API      Collaboration sessions          MCP server
  |                   |                              |
  +-------------------+------------------------------+
                      |
             Application services
             Identity and access policies
             Knowledge and board operations
             Requests and automation rules
                      |
           +----------+----------+
           |                     |
     SQLx repositories       Asset storage
     SQLite or PostgreSQL    Filesystem or S3
```

| Boundary | Contract |
|---|---|
| Web application to API | ConnectRPC over HTTP with Protobuf service definitions and a typed TypeScript client |
| Browser to collaboration sessions | WebSocket with Yjs-compatible synchronization and awareness messages |
| Agent to MIND | MCP tools, resources, and optional events over Streamable HTTP |
| Modules in the backend | Typed Rust calls with explicit dependencies |
| Separately deployed internal services, if introduced | ConnectRPC with versioned Protobuf contracts |

No separate collaboration service, message broker, Redis instance, vector
database, or internal RPC hop is needed for the initial deployment. A future
service split should solve a measured scaling or isolation problem. For
example, distributing live sessions would first require a plan for routing
clients and agent writes to the same authoritative room.

## ConnectRPC contracts

Define the application API in versioned Protobuf packages under `proto/mind/`.
For example, a board service in `mind.boards.v1` can expose the operations to
create a board, list its contents, and change its settings. Keep the service
contract independent of SQL tables, the canvas renderer, and Yrs internals.

1. Use Buf to lint schemas, check compatibility against the previous contract,
   and drive reproducible code generation. Pin generator versions. Reserve
   removed field numbers and names.
2. Generate Rust messages and service traits with [Connect for Rust](https://connectrpc.com/docs/rust/getting-started/)
   and Buffa. Mount the Connect router in [Axum](https://connectrpc.com/docs/rust/deployment/)
   alongside the other routes. Use Tower middleware for session context,
   request limits, and tracing.
3. Generate TypeScript messages and service descriptors with Protobuf-ES.
   Use [Connect-Web](https://connectrpc.com/docs/web/getting-started/) to
   construct typed clients for the frontend. Prefer unary calls for ordinary
   reads and commands. Map domain errors to stable Connect error codes.
4. Let Axum handle Google sign-in redirects and callbacks, OAuth endpoints,
   file transfers, health checks, and WebSocket upgrades directly. Keep live
   editing on its bidirectional sync protocol and MCP on its standard endpoint.

Only cross a network boundary when a caller is in a separate process. MCP
tools call the same Rust use cases as Connect handlers. If a module becomes
a separate service, give it a focused Connect contract for its internal callers.

## Planned repository layout

The layout below describes the target structure. Add a crate when it has a
concrete responsibility and tests.

```text
proto/mind/                   Versioned Protobuf packages by feature
buf.yaml                      Module, lint, and compatibility policy
buf.gen.yaml                  Rust and TypeScript generation
backend/
  Cargo.toml                  Cargo workspace
  crates/
    server/                   Binary, configuration, dependency wiring, jobs
    domain/                   Entities, value types, permission rules
    application/              Use cases and persistence interfaces
    persistence/              SQLx repositories, migrations, asset adapters
    collaboration/            Yrs sessions, synchronization, presence
    rpc/                      Generated bindings and Connect service adapters
    http/                     Axum routes, browser sessions, file transfers
    mcp/                      Agent authorization, tools, resources, events
  migrations/
    postgres/
    sqlite/
  tests/                      Cross-module and database integration tests
frontend/
  src/
    app/                      Routing, providers, workspace shell
    features/                 Boards, documents, collections, search, sharing
    components/ui/            Shared accessible UI primitives
    lib/                      API client and browser integrations
    styles/                   Design tokens and themes
  tests/
tests/e2e/                    Browser and multi-user scenarios
deploy/docker/                Container build and deployment assets
assets/                       Repository and brand assets
compose.yaml                  Local deployment topology
justfile                      Common development commands
```

### Dependency rules

- Organize code inside crates by feature. Keep board operations together,
  for example, with distinct entry points for Connect and MCP.
- The domain is independent of Axum, SQLx, wire formats, and browser types.
  Application services own use cases and transaction boundaries. Adapters
  implement the interfaces those use cases need.
- The server assembles concrete dependencies. Keep SQL in repositories and
  avoid a generic CRUD abstraction that hides workspace and access checks.
- Connect, HTTP, and MCP validate inputs, establish the actor, and call application
  services. A WebSocket connection must also enforce the current access policy.
- Keep protocol types at the boundary. Generate API types from Protobuf. Test the
  shared Yjs document format with fixtures that both languages can read.

## Backend choices

| Responsibility | Technology |
|---|---|
| Runtime and HTTP | Rust, Tokio, Axum, Tower |
| Application RPC | ConnectRPC, Buffa, Protobuf, Buf |
| JSON and input validation | Serde, Garde |
| Persistence | [SQLx](https://github.com/launchbadge/sqlx) with versioned migrations for each database |
| Browser identity | Google OpenID Connect and server-side sessions |
| Authorization | Workspace roles, resource grants, and scoped agent connections |
| Collaboration | [Yrs](https://github.com/y-crdt/y-crdt) and WebSockets |
| Agent interface | [Official Rust MCP SDK](https://github.com/modelcontextprotocol/rust-sdk) (`rmcp`) |
| Errors and diagnostics | Typed errors with thiserror, anyhow at application boundaries, tracing |

## Frontend choices

| Responsibility | Technology |
|---|---|
| App and build | React, TypeScript, Vite, pnpm, React Router |
| Interface and motion | Tailwind CSS, shadcn/ui, Radix primitives, Lucide, Motion |
| Canvas | React Flow with custom whiteboard interactions and ELK.js layout |
| Rich text | Tiptap and ProseMirror |
| Live content | Yjs and awareness over WebSocket |
| State outside live content | TanStack Query for server data, Zustand for local interaction state |
| Testing | Vitest and Playwright |

Keep the canvas renderer independent of the stored content model. Selection,
viewport, and open panels are local UI state. Durable board geometry belongs
to the shared board. Rendering a new view should not create a second editable
copy of an item.

## Storage and deployment

Use SQLite and local file storage for daily development. Deploy with
PostgreSQL and persistent asset storage through Docker Compose. Support an
S3-compatible adapter for hosted assets. Store asset metadata and access
relationships in SQL. Serve the bytes only after an access check.

Maintain equivalent schema behavior across the two migration sets. Run the
same repository tests against both engines, including constraints, rollback,
workspace isolation, and search visibility. Database-specific full-text search
can sit behind one search interface. Keep database jobs and durable agent
requests in SQL so restarts do not discard pending work.

Production configuration includes the public origin, database connection,
Google credentials and redirect settings, session secrets, registration
policy, and storage settings. Keep secrets outside the repository. Plan
backups and restoration for database state and asset bytes together.

## Quality gates

- Use `just` for repeatable development tasks. Run Rust formatting, Clippy,
  cargo-nextest, and dependency auditing in CI alongside frontend type checks,
  linting, Vitest, and production builds.
- Test upgrades from an existing database as well as fresh migrations.
  Check Protobuf compatibility and regenerate both bindings in CI.
- Verify Yjs and Yrs interoperability, concurrent edits, reconnection, and
  restoration before relying on the collaboration layer.
- Exercise real user and agent flows in integration tests. Include rejected
  operations through Connect, HTTP, MCP, WebSockets, and shared links.
- Validate the [roadmap scenarios](docs/ROADMAP.md) across browser sessions.
  Never depend on example content or mock identities in production paths.
