# Content and collaboration

[Overview](../README.md) · [Architecture](../ARCHITECTURE.md) · [Access](ACCESS.md) · [Agent requests](MCP.md)

## What persists

| Concept | Meaning |
|---|---|
| Workspace | Ownership and access boundary for personal or organization content |
| Item | A durable record with a stable ID, type, properties, and optional editable body |
| Board | An item containing a spatial arrangement of other items |
| Placement | One appearance of an item on a board, with position, size, stacking order, and presentation |
| Relation | A named semantic link between items that can surface as a backlink |
| Asset | A stored file with metadata and access-controlled references |
| Revision | A recoverable change attributed to a user or an agent connection |
| Request | An instruction anchored to selected content with enough context to resume later |

For example, one screenshot can appear as a thumbnail in a collection, a large
card on a board, and a reference in a report. Editing its caption updates the
shared item. Resizing the card changes one placement. Removing a placement
leaves the source item and its other appearances intact.

A mind map is a view of connected items with a layout. A collection is a view
of records with chosen fields, filters, and ordering. A drawn arrow can be
purely visual. A relationship that should be discoverable across views needs
an explicit semantic link.

## Ownership of state

| State | Authority |
|---|---|
| Identity, membership, grants, item metadata, semantic links, jobs | SQL transactions |
| Rich text and spatial edits | Yjs in the browser and Yrs in the server room, persisted as binary state and updates in SQL |
| Searchable text and previews | Derived projections that can be rebuilt from the authoritative data |
| File bytes | Asset storage |
| Presence, pointers, and live selections | Ephemeral awareness messages |
| Current zoom, viewport, and open panels | Local browser state |

Keep editable content separate from placement data. A board contains stable
references to items. Independently protected documents have their own sync
boundaries. Avoid putting private content in any shared document that an
unauthorized reader can download, even if the UI would hide it.

## An edit from each side

1. A browser opens a board through Connect. The server verifies membership
   and access, then returns the visible board metadata.
2. The browser joins an authorized WebSocket room. Yjs and Yrs synchronize
   the missing state. Awareness conveys cursors, selections, and presence.
3. The user moves a card. Its placement changes on this board. A second user
   can edit the underlying text at the same time.
4. An agent requests the current selection and adds a related group. Its
   MCP handler verifies the grant and uses the same application operations
   and live room as the browser. The agent targets stable IDs and chooses
   space near the selection, preserving manually arranged cards.
5. Persist accepted changes, record attribution, and deliver committed
   changes to connected clients. A reconnecting user can recover the same
   board after a backend restart.

Use Connect for commands such as creating a board or changing its settings.
Route changes to live collaborative fields through the room, including
server-originated changes. Avoid replacing a live room with a stale SQL
snapshot. A conflict-free replicated data type (CRDT) can merge concurrent
edits, but the application must still check permissions, references, and
domain invariants.

## History and recovery

- Group related edits into understandable revisions. Record user identity,
  delegated agent connection, request ID when present, and affected items.
- Distinguish an individual's undo from restoring a shared revision. A
  restore creates a new revision and remains visible to collaborators.
- Use binary snapshots and incremental updates for recovery. Keep product
  history independent of synchronization log compaction.
- Rebuild search indexes after restoration and reconcile queued work against
  current access and content. Avoid repeating a completed agent change when a
  delivery is retried.

## Early interoperability checks

Validate [React Flow whiteboard interactions](https://reactflow.dev/learn/advanced-use/whiteboard)
and [Yrs](https://github.com/y-crdt/y-crdt) before expanding the editor.
Exercise the browser and Rust implementations against each other.

- Round-trip Tiptap rich text, nested maps, card geometry, drawings, Unicode,
  and labeled connections in both directions.
- Interleave two browser edits with an agent write. Reorder and repeat
  updates, disconnect, reconnect, and compare the resulting content.
- Preserve manual placements during automatic layout of a selected branch.
  Measure pan, zoom, drawing, and selection responsiveness on dense boards.
- Restart the backend, reload from persistent storage, and restore an earlier
  revision on both SQLite and PostgreSQL.
- Remove access during editing and confirm that the previous room and any
  agent connection can no longer read or apply changes.
