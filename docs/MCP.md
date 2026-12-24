# Connect an MCP client

[Overview](../README.md) · [Access](ACCESS.md) · [Collaboration](COLLABORATION.md)

MemoKarta serves tools, resources, and live updates over Streamable HTTP at
`/mcp`. Give instructions in your external client. You can keep editing in
MemoKarta while the client reads a board or adds material.

## Choose a workspace

You can connect your personal workspace or an organization where you are
an owner, admin, or editor. Each connection belongs to your account and
covers one workspace. **The client can read everything you can see there,
including private items.** Only connect a client you trust.

Open the workspace menu in the top left and choose **MCP connections**
(**Подключения MCP** in Russian). Copy the server address into the client.
With `just local`, the address is `http://127.0.0.1:8080/mcp` for a client
running on the same machine.

### Browser authorization

1. Start the connection in the client. Sign in to MemoKarta if prompted.
2. Check the client name and redirect address. Choose the workspace in
   the consent screen. The server address is the same for all workspaces.
3. Review the requested permissions and choose **Allow access**. If the
   client needs a permission it did not request, configure the client to
   request that scope and authorize it again.

### Manual token

In **MCP connections**, open **Create a manual access token**. Enter a
recognizable connection name, choose permissions, and select **Create token**.
Copy the token into the client's Bearer token field before choosing **Done**.
MemoKarta displays the token once. It expires after 90 days.

### Permissions and disconnection

| Permission | Scope | What it allows |
|---|---|---|
| Read accessible boards, files and documents | `knowledge:read` | Required. Read visible content, history, and files, and subscribe to item updates. |
| Create and edit content | `knowledge:write` | Create and edit items, change layouts and collections, and restore revisions. |
| Upload files | `assets:write` | Upload file bytes and receive an asset ID. |

The two optional permissions are independent. To upload an image and place
it on a board, enable both. Existing tokens retain their supported scopes.
New authorizations accept only the scopes above.

To revoke access, open **MCP connections** in that workspace. Under
**My connections**, choose **Disconnect** beside the client and confirm.
MemoKarta invalidates its tokens and ends its live subscriptions. Saved content
and revision history remain available.

## Work with a collection

A canvas selection is temporary. To give a client a specific set of cards,
select them in MemoKarta and choose **Create collection from selection**. Name
the collection *Movement ideas*, then refer to that name in your client.
A collection helps identify the material within the authorized workspace.

1. Call `get_workspace` with `{}` to confirm the workspace, its home board
   ID (`workspace.home`), and the granted `scopes`.
2. Call `search` with `{"kind":"collection","query":"Movement ideas"}`.
   Use the matching item's ID with `get_collection`. Its `items` include
   visible tag matches. Its `picked` array contains explicitly chosen IDs.
3. Call `get_item` for full source text and properties. Find the destination
   board with `search` and `{"kind":"board"}`, then inspect it with `get_board`.
4. With write access, call `create_item` to add a comparison document. Omit
   both coordinates to place it beside the existing cards. Keep the returned
   `item_id` for future edits and `placement_id` for layout changes.

Use these example arguments for `create_item`. Replace `board_id` with the
destination ID and generate a fresh `operation_id` for this write.

```json
{
  "board_id": "5027f661-20cd-4607-984c-890ab8a25ef2",
  "operation_id": "8b5e91b6-3613-4896-a459-f75725c719f5",
  "kind": "document",
  "content": {
    "title": "Movement tradeoffs",
    "text": "A dash is fast but hard to stop. A grapple offers reach but needs an anchor. A jump is easy to learn but has a fixed arc."
  }
}
```

## Tool reference

`tools/list` returns the [tools](../backend/crates/mcp/src/tools.rs)
available to the current connection and their input schemas.

| Scope | Tools | Usage |
|---|---|---|
| `knowledge:read` | `get_workspace`, `search` | Discover the workspace and find items by text, kind, or tag. |
| `knowledge:read` | `list_blocks` | Discover native card kinds, layouts, examples, and spatial/connector guidelines. |
| `knowledge:read` | `get_board`, `get_item`, `get_collection` | Pass the item's `id` to read layout, layout warnings, content, or collection membership. |
| `knowledge:read` | `render_board`, `render_item` | Render a visible board, frame, or card as a clean PNG preview image (default `show_diagnostics: false`, optional `include_warnings: false` to omit diagnostic metadata, or `show_diagnostics: true` for visual overlap/overflow overlays). |
| `knowledge:read` | `get_history` | Read up to 100 recent revisions and their authors. |
| `knowledge:write` | `create_item`, `update_item` | Add an item to a board or replace an existing item's content. |
| `knowledge:write` | `edit_collection` | Add or remove explicit members by item ID. |
| `knowledge:write` | `apply_changes` | Create, place, move, remove, or connect cards in one board transaction. |
| `knowledge:write` | `restore_revision` | Restore a revision as a new version. |
| `assets:write` | `create_asset_upload` | Create a short-lived, single-use HTTP `PUT` upload URL for local files up to 16 MiB so file bytes do not pass through the model. |
| `assets:write` | `upload_asset` | Upload a file up to 16 MiB from a public HTTPS `url`, or fallback inline `base64` for small payloads. |

- Boards are infinite 2D canvases with unbounded positive and negative
  coordinates—users pan, zoom, and jump between frames. Leave generous spacing
  between cards and sections, and freely move, expand, or reorganize placements
  into open space via `apply_changes.place` rather than crowding items into a
  tight viewport.
- To create a nested board, call `create_item` with `kind` set to `board`
  and the parent board's ID as `board_id`.
- Build larger boards incrementally with small `apply_changes` batches (~10–15
  items or one frame/section per call) rather than a single monolithic payload.
  Create target frames first (or in the same batch) before navigation blocks
  that reference `frame_id`.
- In `apply_changes`, `operation_id`, `place[].id`, and `connect[].id` are
  optional (generated by the server when omitted), and you can use short local
  symbolic refs such as `"$frame_ux"` or `"$card_1"` across `create[]`,
  `place[]`, `connect[]`, and navigation rows. The server resolves them to real
  UUIDs and returns the mapping in `id_map`. Reuse the same `operation_id` UUID
  when retrying a `create_item` or `apply_changes` call (symbolic refs and
  omitted IDs resolve deterministically from `operation_id`). Use a new UUID for
  a different operation.
- Use placement IDs for the endpoints of a board connection. Removing a
  placement leaves the underlying item intact.
- Before `update_item`, fetch the latest `version` and full `content` with
  `get_item`. Search results truncate text and omit properties. To rename a
  document, change only `content.title` and send the full object. Replacing
  document text resets formatting and inline references.
- For `restore_revision`, pass the item's `id`, its current `version`, and
  the chosen revision's ID from `get_history` as `revision_id`.
- To upload a local file without passing binary data through the model, call
  `create_asset_upload` with the file `name` (and optional `size_bytes`), `PUT`
  the raw file bytes to the returned `upload_url`, and pass `asset_id` to
  `create_item` with `kind` set to `image` or `file`. For remote public HTTPS
  files, call `upload_asset` with `name` and `url`. Keep `base64` on
  `upload_asset` only as a fallback for small payloads. The upload must belong
  to the authorizing user and the same workspace.

## Resources and live updates

Use `resources/list` to discover items. Use `resources/read` with
`mind://item/<id>` for JSON or `mind://asset/<id>` for file bytes and the
media type. Boards use the same item URI scheme as documents and cards.

A client that supports `subscriptions/listen` can include item URIs in
`notifications.resourceSubscriptions`. Check the accepted URIs in
`notifications/subscriptions/acknowledged`. When a visible item changes,
MemoKarta can notify subscribers to that item and to boards containing it.
On `notifications/resources/updated`, read the URI again for fresh content.

Subscriptions last for the open stream. After a disconnect, subscribe again
and re-read the current resources to catch up. The
[client integration tests](../frontend/tests/mcp.e2e.ts) show the HTTP
headers, subscription messages, and revocation behavior.

## OAuth details for client authors

The protected resource metadata is at
`/.well-known/oauth-protected-resource/mcp`. The authorization server
advertises its endpoints and scopes at
`/.well-known/oauth-authorization-server`.

Use the authorization code flow with S256 PKCE. When including `resource`,
send the absolute MCP URL; omitting it defaults to `/mcp`. The default
scope is `knowledge:read`. Access tokens last one hour. Refreshing rotates
both tokens and renews the 30-day refresh window. Store the new pair before
the next refresh. Reusing an old refresh token revokes the connection.
