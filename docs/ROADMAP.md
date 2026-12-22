# Implementation roadmap

[Overview](../README.md) · [Architecture](../ARCHITECTURE.md) · [Product](PRODUCT.md)

Build a working path through the product early. The first milestone combines
sign-in, a shared board, a real MCP client, and a second browser session.
Use it to test the boundaries that would be expensive to change later.

## 1. Foundation

Set up the Rust workspace, frontend shell, shared UI primitives, themes,
ConnectRPC contracts, generated clients, and reproducible development and CI
commands. Establish SQLite and PostgreSQL migrations, persistent assets, and a
Docker Compose deployment.

Implement invitation-only Google sign-in, personal workspaces, organizations,
membership management, and visibility rules. Establish application-level
authorization before exposing an operation through any transport.

Validate a browser-to-Axum Connect call, a round trip between Yjs and Yrs,
and an authenticated MCP connection. Prototype React Flow drawing, selection,
and large-board navigation early enough to revisit the rendering choice.

**Acceptance.** An invited user signs in and creates an organization. A
second user joins with the assigned role. An unrelated user cannot discover
the workspace. Both database engines pass the same access tests.

## 2. First usable board

Deliver the infinite home board, nested boards, text cards, images, bookmarks,
source links, and connectors. Include drag, resize, snapping, selection,
manual positioning, initial automatic layout, undo, and redo.

Add multiplayer editing, presence, cursors, and durable recovery. Expose a
small set of authorized MCP operations for reading and populating a board.
Support scoped authorization before connecting an agent to real user data.

### First end-to-end scenario

1. Sign in with an invitation and open the personal home board.
2. Create an organization, invite an editor, and open a nested board.
3. Authorize an external MCP client for that organization. Ask it to populate
   the board with research, images, sources, and connections.
4. Move cards in one browser while the other editor changes their content.
   Have the agent add a related group. Check that the manual layout survives.
5. Reload both browsers and restart the backend. Verify content, positions,
   links, and attribution.
6. Attempt to access the board from an unrelated account. Remove the editor
   and confirm that their live connection and delegated access stop working.

## 3. Knowledge and creative tools

Expand rich text editing, mind maps, frames, columns, grouping, freehand
drawing, shapes, alignment, structured collections, and extensible properties.
Add tags, backlinks, workspace search, the inspector, and revision restoration.

**Acceptance.** Reference a single item from a board, collection, and document.
Edit it once, see the change in all three views, and restore the previous
version. Independent placement changes survive the restore.

## 4. Agent workflows

Expand context retrieval, batch editing, scoped layout, selection previews,
and change history. Add durable requests, subscription management, event
delivery, configurable rules, and user-facing controls for agent grants.

**Acceptance.** Select an area, leave an instruction, and close the browser.
A subscribed agent can complete the request. A client without event support
can discover a pending request later. Repeated delivery creates one result.

## 5. Sharing and hosted release

Finish private board controls, restricted access management, and revocable
public links with optional nested content. Add responsive mobile viewing,
capture, and basic editing. Exercise production asset storage, backup and
restore, request limits, monitoring, and recovery.

**Acceptance.** An anonymous mobile visitor can read only the shared material.
An excluded nested board remains private. Revoking the link stops further
access. A restored deployment can load the same documents and asset bytes.

## Later product choices

Open registration can be enabled once the hosted service is ready. Keep
development access free. Billing, subscription tiers, independent service
deployment, and offline-first synchronization are outside the initial release.
