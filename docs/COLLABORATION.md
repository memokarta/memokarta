# Content and collaboration

[Overview](../README.md) · [Architecture](../ARCHITECTURE.md) · [Access](ACCESS.md) · [MCP connections](MCP.md)

## What persists

| Concept | Meaning |
|---|---|
| Workspace | Ownership and access boundary for personal or organization content |
| Item | A durable record with a stable ID, type, properties, and optional editable body |
| Board | An item containing a spatial arrangement of other items |
| Placement | One appearance of an item on a board, with position, size, stacking order, and presentation |
| Relation | A named semantic link between items that can surface as a backlink |
| Asset | A stored file with metadata and access-controlled references |
| Collection | A set of explicitly chosen items and items that match any of its tags |
| Revision | A recoverable change attributed to a user and, for MCP edits, the connection they authorized |

For example, one screenshot can appear as a row in a collection, a large
card on a board, and a reference in a report. Editing its title updates the
shared item. Resizing the card changes one placement. Removing a placement
leaves the source item and its other appearances intact.

A mind map connects placements on a board. An arrow can be purely visual.
Enable **Show in backlinks** on a connection to make the source item appear
in the target's backlinks. Backlinks also include visible boards where an
item is placed and documents that reference it.

## Ownership of state

| State | Authority |
|---|---|
| Identity, membership, grants, item metadata, links, and collection membership | SQL transactions |
| Text bodies | Yjs in the browser and Yrs on the server, with binary state saved per revision |
| Board geometry and connections | Validated board commands applied to Yrs maps on the server |
| Searchable text and previews | Derived projections that can be rebuilt from the authoritative data |
| File bytes | Asset storage |
| Presence, pointers, and live selections | Ephemeral awareness messages |
| Current zoom, viewport, and open panels | Local browser state |

Keep editable content separate from placement data. A board contains stable
references to items. Independently protected documents have their own sync
boundaries. Avoid putting private content in any shared document that an
unauthorized reader can download, even if the UI would hide it.

## Editing a board together

1. A browser opens a board through Connect. The server verifies membership
   and access, then returns the visible board metadata.
2. The browser joins the board's WebSocket room for presence and refresh
   messages. Moving a card sends a Connect `ApplyChanges` command with the
   placement ID. A second user can edit the underlying text at the same time
   through the item's own WebSocket room.
3. An authorized MCP client reads the board with `get_board` and adds a
   document with `create_item`. The client can work from a saved collection
   or item IDs. Live browser selections stay within the board room.
4. The application validates each change, records a revision, and commits
   before notifying connected clients. Browsers refresh affected views.
   [MCP subscribers](MCP.md#resources-and-live-updates) receive a resource
   URI and can read its latest contents.

Browser text updates merge through Yjs and Yrs. The MCP `update_item` tool
replaces content using a version check. Start from the full `get_item`
response and preserve unchanged fields. Changing a document's text this
way starts a new editing session and replaces rich formatting and inline
references. Open editors need to reload before continuing.

## History and recovery

- Open **History** in a document or **Version history** in a card's details.
  MCP revisions show the connection name alongside the authorizing user.
- Restoring an earlier version creates a new revision for everyone. Restoring
  a card leaves its placements alone. Restoring a board can change those
  placements and their connections.
- Reuse the same `operation_id` for retries of one board change. MemoKarta checks
  the board, authorizing user, and operation ID to avoid duplicate writes.
- On reconnect, browsers reload saved state. MCP clients renew subscriptions
  and fetch current resources. The database holds the revision history.

## Early interoperability checks

Validate [React Flow whiteboard interactions](https://reactflow.dev/learn/advanced-use/whiteboard)
and [Yrs](https://github.com/y-crdt/y-crdt) before expanding the editor.
Exercise the browser and Rust implementations against each other.

- Round-trip Tiptap rich text, nested maps, card geometry, drawings, Unicode,
  and labeled connections in both directions.
- Interleave two browser edits with an MCP write. Reorder and repeat
  updates, disconnect, reconnect, and compare the resulting content.
- Preserve manual placements during automatic layout of a selected branch.
  Measure pan, zoom, drawing, and selection responsiveness on dense boards.
- Restart the backend, reload from persistent storage, and restore an earlier
  revision on both SQLite and PostgreSQL.
- Remove a member during editing and confirm that the previous room and
  the member's MCP connections lose access to that workspace.
