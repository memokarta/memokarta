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
Keep each connection within the chosen workspace and its approved scopes.

### First end-to-end scenario

1. Sign in with an invitation and open the personal home board.
2. Create an organization, invite an editor, and open a nested board.
3. As the invited editor, open **MCP connections** from the workspace menu.
   Authorize a client for that organization with content editing and file
   uploads. In the client, add research, images, and source links to the board.
4. Move cards in one browser while the other editor changes their content.
   Use the client to add a document. Check that the manual layout survives.
5. Reload both browsers and restart the backend. Verify content, positions,
   links, and attribution.
6. Attempt to access the board from an unrelated account. As the owner,
   remove the editor and confirm that their live session and MCP access
   end in that organization.

## 3. Knowledge and creative tools

Expand rich text editing, mind maps, frames, columns, grouping, freehand
drawing, shapes, alignment, structured collections, and extensible properties.
Add tags, backlinks, workspace search, the inspector, and revision restoration.

**Acceptance.** Reference a single item from a board, collection, and document.
Edit it once, see the change in all three views, and restore the previous
version. Independent placement changes survive the restore.

## 4. MCP connections and live updates

Exercise [browser authorization and manual tokens](MCP.md) against the
same workspace. Verify that clients can discover their available tools,
read a named collection, and subscribe to changes on a board.

**Acceptance.** A read-only connection can follow changes but cannot write.
A client with upload permission can store and retrieve a file. Placing the
file on a board also requires content editing. Retrying a creation with the
same operation ID leaves one card. Disconnecting the client ends its live
subscription and prevents further access with that token.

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
