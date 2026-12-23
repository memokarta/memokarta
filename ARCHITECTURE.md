# MemoKarta architecture

[Overview](README.md) · [Content and collaboration](docs/COLLABORATION.md) · [Access](docs/ACCESS.md) · [MCP](docs/MCP.md)

MemoKarta is a server-backed web application. A single Rust binary serves the API,
collaboration sessions, and MCP endpoint. A modular monolith keeps permission
checks, live edits, and durable writes close together while those behaviors
are evolving. The browser and external MCP clients use the same application
services. MCP access also depends on the connection's workspace and scopes.

## System boundaries

```text
React browser                                  External MCP client
  | ConnectRPC        | WebSocket                    | MCP over HTTP
  v                   v                              v
Connect API      Collaboration sessions          MCP server
  |                   |                              |
  +-------------------+------------------------------+
                      |
             Application services
             Identity and access policies
             Knowledge and board operations
             Files, revisions and sharing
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
| External client to MemoKarta | MCP tools, resources, and live resource subscriptions over Streamable HTTP at `/mcp` |
| Modules in the backend | Typed Rust calls with explicit dependencies |
| Separately deployed internal services, if introduced | ConnectRPC with versioned Protobuf contracts |

No separate collaboration service, message broker, Redis instance, vector
database, or internal RPC hop is needed for the initial deployment. A future
service split should solve a measured scaling or isolation problem. For
example, distributing live sessions would require a way to deliver changes
from both Connect and MCP writes to subscribers on other application instances.

## ConnectRPC contracts

The browser calls three services at `/rpc/mind.v1.<Service>/<Method>`.

| Service | Responsibility |
|---|---|
| [`WorkspaceService`](proto/mind/v1/workspace.proto) | Sessions, organizations, invitations, and membership |
| [`BoardService`](proto/mind/v1/board.proto) | Boards, items, collections, search, revisions, and sharing |
| [`McpService`](proto/mind/v1/mcp.proto) | The signed-in user's connections through `ListConnections`, `CreateToken`, and `RevokeConnection` |

External clients use [MCP](docs/MCP.md) at `/mcp` with a Bearer token.
The browser uses its session to manage those connections. The
[Rust build](backend/crates/rpc/build.rs) and [TypeScript generator](buf.gen.yaml)
exclude the deprecated service definition from the generated bindings.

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

## Repository layout

```text
proto/mind/v1/                Versioned Protobuf contracts
buf.yaml                      Module, lint, and compatibility policy
buf.gen.yaml                  TypeScript generation
backend/
  Cargo.toml                  Cargo workspace
  crates/
    server/                   Binary, configuration and dependency wiring
    domain/                   Entities, value types, permission rules
    application/              Use cases, permissions and integration tests
    persistence/              SQLx repositories, migrations, asset adapters
    collaboration/            Yrs state, text extraction and board layouts
    rpc/                      Rust code generation in build.rs and Connect handlers
    http/                     Axum, browser sessions, OAuth, files and live rooms
    mcp/                      Bearer authentication, tools, resources and subscriptions
    render/                   Spatial layout estimation, diagnostics, and SVG-to-PNG rendering
  migrations/
    common/
    postgres/
    sqlite/
frontend/
  src/
    app/                      Routing, providers, workspace shell
    features/                 Boards, documents, collections, search, sharing and MCP connections
    components/ui/            Shared accessible UI primitives
    lib/                      API client and browser integrations
    styles/                   Design tokens and themes
  tests/                      Playwright browser and multi-user scenarios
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
| Authorization | Workspace roles, resource grants, and scoped MCP connections |
| Collaboration | [Yrs](https://github.com/y-crdt/y-crdt) and WebSockets |
| MCP server | [Rust MCP SDK](https://github.com/modelcontextprotocol/rust-sdk) (`rmcp`) |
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

Keep the canvas renderer independent of the stored content model. The
viewport and open panels are local UI state. Browsers can share cursors
and selections as temporary presence data. MCP clients use persisted items,
placements, and collections to identify content. Multiple views can point
to the same item.

## Storage and deployment

Development uses SQLite and local files. Docker Compose runs one application
process with PostgreSQL and a persistent attachment volume or a private S3
bucket. SQL stores metadata and access relationships. Every file request is
authorized before the server reads the bytes.

SQLx applies shared migrations first and tracks the dialect-specific migrations
separately. SQLite uses FTS5 and a single connection. PostgreSQL uses a GIN
index and serializes board writes by locking the workspace row. SQL stores
connection grants, token hashes, and revision attribution. MemoKarta filters
stored grants to the [supported scopes](backend/crates/domain/src/mcp.rs)
when reading them.

After an edit commits, the application broadcasts the workspace and item
IDs in process. WebSocket sessions refresh affected views. MCP subscriptions
check current visibility before sending updates for matching resource URIs.
Presence and notifications are transient. Reconnecting clients subscribe
again and read the latest state from storage.

Production configuration includes the public origin, database connection,
Google credentials and redirect settings, operator addresses, registration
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
- Exercise browser and MCP flows in integration tests. Include rejected
  operations through Connect, HTTP, MCP, WebSockets, and shared links.
- Validate the [roadmap scenarios](docs/ROADMAP.md) across browser sessions.
  Never depend on example content or mock identities in production paths.
