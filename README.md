<img src="assets/icon.svg" width="64" height="64" alt="">

# MemoKarta

MemoKarta is a visual knowledge base for personal research and shared projects.
Arrange cards on a canvas, connect ideas, and write documents that link back
to their sources. An external AI client can read and edit the same material
through the Model Context Protocol (MCP).

![MemoKarta board showing a frame of movement cards connected to a collection and a comparison document](assets/preview.png)

## Run locally

Use Rust 1.99, Node.js 24, pnpm 10.28, and `just`. Have a native C toolchain
and CMake available for the Rust build. Run both commands from the repository
root.

```sh
just setup
just local
```

Open [MemoKarta on loopback](http://127.0.0.1:8080) and choose **Continue locally**
with `dev@mind.local`. This command opts into development accounts and serves
the web app and API together. SQLite and uploads persist in
`backend/mind.sqlite` and `backend/.data/`. The server applies migrations at
startup.

Your home board starts empty. Double-click to write a note. Select a card
and click **+** to add a branch. Shift-click several cards, then choose
**Create collection from selection**. In a document, choose **Link a card**
to reference the original. Open **Backlinks** to see where a document is used.

Press `?` for shortcuts. Use the account menu to switch between English and
Russian or change the theme.

## Work with others

Create an organization in the workspace menu. Under **Manage members**,
choose an email and role, create an invitation link, and send it manually.
The invited person can use the link once within seven days. For visitors,
use **Share** to create and preview a read-only link.

## Connect an MCP client

**Read access includes private items.** A client can read everything you can
see in the chosen workspace. Naming a collection tells the client what to
work on without changing that access.

1. Open the workspace menu in the top left and choose **MCP connections**.
   You need an owner, admin, or editor role.
2. Copy the address ending in `/mcp` into your client's Streamable HTTP
   settings. In the browser, choose the workspace and review permissions.
   Enable **Create and edit content** for the example below, then choose
   **Allow access**. Clients without OAuth can use a
   [manual token](docs/MCP.md#manual-token).
3. On a board called *Game design*, select three cards about movement.
   Choose **Create collection from selection** and name it *Movement ideas*.
   Try this prompt in your connected client.

> Read the cards in “Movement ideas”. Create a document on the “Game design”
> board comparing the options and listing one tradeoff for each. Leave the
> existing cards in place.

To revoke access, return to **MCP connections** and choose **Disconnect**
beside the client. See the [MCP guide](docs/MCP.md) for available tools,
file uploads, and live updates.

## Product and engineering guides

| Guide | What it covers |
|---|---|
| [Product](docs/PRODUCT.md) | Home board, editing, research workflows, and visual direction |
| [Architecture](ARCHITECTURE.md) | Rust backend, React frontend, repository layout, and deployment |
| [Access and sharing](docs/ACCESS.md) | Google sign-in, invitations, organizations, private boards, and public links |
| [Collaboration](docs/COLLABORATION.md) | Content model, live editing, persistence, MCP writes, and restoration |
| [MCP connections](docs/MCP.md) | Authorization, permissions, tools, files, and live resource updates |
| [Roadmap](docs/ROADMAP.md) | Implementation order and acceptance scenarios |

## Stack

- **Web** uses React and TypeScript with an infinite canvas and a rich text editor.
- **Backend** uses Rust, Axum, and Tokio in one deployable application.
- **API** uses ConnectRPC and Protobuf with generated Rust and TypeScript bindings.
- **Storage** uses SQLite for local development and PostgreSQL for deployment.
- **Multiplayer** uses Yjs in the browser and Yrs in Rust over WebSockets.
- **MCP** uses Streamable HTTP for tools, resources, and live subscriptions.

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

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) for local workflow, verification checks,
and pull request guidelines. Report security vulnerabilities privately as
described in [SECURITY.md](SECURITY.md).

## License

MemoKarta is licensed under the [GNU Affero General Public License v3.0](LICENSE)
(`AGPL-3.0-only`).
