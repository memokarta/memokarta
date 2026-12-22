<img src="assets/icon.svg" width="64" height="64" alt="">

# MIND

MIND is a visual knowledge base where people and AI agents work on the same
boards, documents, and collections. Start with a rough idea, ask an agent to
gather material, then move, connect, and edit what it brings back.

## Run locally

Use Rust 1.99, Node.js 24, pnpm 10.28, and `just`. Have a native C toolchain
and CMake available for the Rust build. Run both commands from the repository
root.

```sh
just setup
just local
```

Open [MIND on loopback](http://127.0.0.1:8080) and choose **Continue locally**
with `dev@mind.local`. This command opts into development accounts and serves
the web app and API together. SQLite and uploads persist in
`backend/mind.sqlite` and `backend/.data/`. The server applies migrations at
startup.

Your home board starts empty. Double-click to write a note. Select a card
and click **+** to add a branch. Shift-click several cards, then choose
**Create collection from selection**. In a document, choose **Link a card**
to reference the original.
Press `?` for shortcuts. Use the account menu to switch between English and
Russian or change the theme.

## Work with others

Create an organization in the workspace menu. Under **Manage members**,
choose an email and role, create an invitation link, and send it manually.
The invited person can use the link once within seven days. For visitors,
use **Share** to create and preview a read-only link.

Open **Agents** and select the **Agents** tab for the MCP address and connection
controls. An external client connects to `/mcp`, signs in through the browser,
and requests a workspace and permissions. You can also create a manual token.
Select cards and choose **Ask about selection** to queue work. The external
client runs the model and picks up requests. MIND keeps them available while
the browser is closed.

## A board you can hand back to an agent

Imagine researching three approaches to a game mechanic. An agent gathers
examples, adds screenshots and source links, and groups the findings on a
board. You move the most promising cards together, sketch a connection, and
select the group. You leave one instruction.

> Compare these approaches, find a counterexample for each, and put the
> tradeoffs in a document next to this group.

The agent can read the selection, follow its sources, and add the document
without rearranging the rest of the board. You can inspect and restore its
changes, then share a read-only link to the result.

## Product and engineering guides

| Guide | What it covers |
|---|---|
| [Product](docs/PRODUCT.md) | Home board, editing, research workflows, and visual direction |
| [Architecture](ARCHITECTURE.md) | Rust backend, React frontend, repository layout, and deployment |
| [Access and sharing](docs/ACCESS.md) | Google sign-in, invitations, organizations, private boards, and public links |
| [Collaboration](docs/COLLABORATION.md) | Content model, live editing, persistence, agent writes, and restoration |
| [MCP and automation](docs/MCP.md) | Agent authorization, tools, selection context, subscriptions, and delivery |
| [Roadmap](docs/ROADMAP.md) | Implementation order and acceptance scenarios |

## Stack

- **Web** uses React and TypeScript with an infinite canvas and a rich text editor.
- **Backend** uses Rust, Axum, and Tokio in one deployable application.
- **API** uses ConnectRPC and Protobuf with generated Rust and TypeScript bindings.
- **Storage** uses SQLite for local development and PostgreSQL for deployment.
- **Multiplayer** uses Yjs in the browser and Yrs in Rust over WebSockets.
- **Agents** connect through the Model Context Protocol (MCP). The user chooses
  the external agent that performs the work.

## Deploy with Docker Compose

1. Copy [`.env.example`](.env.example) to `.env`. Set `MIND_ORIGIN` to the
   public HTTPS origin and `MIND_OPERATORS` to the first operator's verified
   Google email. Choose a long URL-safe `POSTGRES_PASSWORD`.
2. Register `<MIND_ORIGIN>/auth/google/callback` as the Google OAuth redirect
   URI. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
3. Run `docker compose up --build -d --wait`. Put an HTTPS reverse proxy in
   front of `127.0.0.1:8080`. Preserve the original Host and Origin, WebSocket
   upgrades for `/live/`, and streaming responses for `/mcp`.

Production requires Google and PostgreSQL. Local accounts are disabled.
Registration is invite-only by default. Back up the database and attachment
volume together. For S3-compatible storage, configure an existing private
bucket with `MIND_S3_BUCKET` and the AWS settings in the environment.

## Development checks

- `just check` runs formatting, Clippy, Rust tests, Protobuf linting, TypeScript,
  ESLint, and Vitest.
- `just postgres` adds the PostgreSQL contracts. Install `cargo-nextest` and set
  `MIND_TEST_POSTGRES` to a disposable database URL.
- `pnpm --dir frontend exec playwright install --only-shell chromium` installs
  the browser for `just e2e`. Leave `MIND_TEST_POSTGRES` unset for in-memory
  SQLite or set it to run the same scenarios against PostgreSQL.
