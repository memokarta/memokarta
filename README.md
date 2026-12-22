<img src="assets/icon.svg" width="64" height="64" alt="">

# MIND

MIND is a visual knowledge base where people and AI agents work on the same
boards, documents, and collections. Start with a rough idea, ask an agent to
gather material, then move, connect, and edit what it brings back.

**Design stage.** This repository describes the product and its planned
architecture. There is no runnable application yet.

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

## Technical direction

- **Web** uses React and TypeScript with an infinite canvas and a rich text editor.
- **Backend** uses Rust, Axum, and Tokio in one deployable application.
- **API** uses ConnectRPC and Protobuf with generated Rust and TypeScript bindings.
- **Storage** uses SQLite for local development and PostgreSQL for deployment.
- **Multiplayer** uses Yjs in the browser and Yrs in Rust over WebSockets.
- **Agents** connect through the Model Context Protocol (MCP). The user chooses
  the external agent that performs the work.

The initial release is invite-only. Every user gets a personal workspace and
can also join organizations. MIND is designed for hosted use, with free access
during development.
