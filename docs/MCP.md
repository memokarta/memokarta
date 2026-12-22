# MCP and automation

[Overview](../README.md) · [Access](ACCESS.md) · [Collaboration](COLLABORATION.md)

MIND exposes knowledge and editing operations to external agents through
the Model Context Protocol (MCP). The user chooses where the model runs.
MIND stores the work, enforces permissions, and makes requests available to
authorized clients. The design has no dependency on a specific chat host,
local CLI, thread ID, or built-in model provider.

## Connection and authorization

Serve `/mcp` over [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports)
using the [Rust SDK](https://github.com/modelcontextprotocol/rust-sdk).
ConnectRPC serves the first-party application API. Both transports invoke the
same Rust application services and access checks.

1. An agent host connects and discovers the [MCP authorization flow](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization).
2. The user signs in to MIND, selects a workspace, reviews the requested
   permissions, and grants access to that client.
3. The client receives a revocable grant for MIND. Google sign-in establishes
   the human identity. Only tokens intended for the MIND resource authorize
   MCP requests.
4. MIND applies the intersection of the current user's access, workspace,
   resource permissions, and granted scopes. Record both the agent connection
   and the authorizing user on writes.

Proposed scopes are `knowledge:read`, `knowledge:write`, `assets:write`,
`requests:manage`, and `automations:manage`. Limit subscriptions and
background work to the same access. A user can inspect and disconnect a client.

## Tool design

Expose useful operations in the vocabulary of the workspace. Agents should
be able to request a compact overview before fetching individual documents
or images. Return stable IDs, revision information, and links back into the
web application. Offer MCP resources for readable boards, documents, and
request context where the client supports them.

These are proposed tool names. The interfaces should be tested against real
agent workflows before their schemas are frozen.

| Intent | Example tools |
|---|---|
| Discover and search | `list_boards`, `search`, `get_context` |
| Inspect knowledge | `get_item`, `get_board`, `get_relations`, `get_changes` |
| Create and edit | `create_board`, `create_item`, `update_blocks`, `update_properties` |
| Arrange and connect | `place_items`, `connect_items`, `layout_selection` |
| Add evidence | `attach_asset`, `add_source` |
| Maintain and recover | `archive_item`, `get_history`, `restore_revision` |
| Handle requests | `list_requests`, `claim_request`, `resolve_request` |
| Configure automation | `list_rules`, `create_rule`, `disable_rule` |

Support batches for related items and connections. Return the affected IDs and
revision. Make retries safe by recognizing repeated operation IDs. A stale
request to replace an edited section should return fresh context for review.
Keep manual positions unless the requested operation explicitly changes them.

## From a selection to a request

Suppose a user selects three cards and asks an agent to compare the sources.
Keep the instruction with the selected item and placement IDs, board ID,
revision, and any relevant text anchors or area bounds. The user can preview
the scope and optionally include a screenshot. A screenshot supplements the
structured selection.

Save the request before notifying subscribers. A connected agent can claim
the request, read current context, add a comparison document beside the
selection, and resolve the request with a link to the result. If the selection
has changed, provide the difference since the captured revision. If permissions
have changed, exclude unavailable material and stop work that is no longer
authorized.

## Events and delivery

| Mechanism | Role |
|---|---|
| Persistent requests and change cursors | Allow a client to resume after a disconnect or pick up work on its next turn |
| [Core MCP subscriptions](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/subscriptions) | Notify a connected client that a subscribed resource changed |
| [MCP Events extension](https://github.com/modelcontextprotocol/ext-events) | Deliver filtered events to hosts that support the negotiated delivery mode |
| [ChatGPT MCP Events](https://developers.openai.com/plugins/build/mcp-events) | An example of a host with signed webhook delivery for eligible cloud conversations |
| [MCP Apps](https://apps.extensions.modelcontextprotocol.io/api/documents/overview.html) | Optional future way to show a board preview inside a compatible host |

The Events extension is in beta. Keep host-specific delivery details behind
an adapter. Verify each target client's capabilities and supported protocol
revision. A resource notification alone does not guarantee an agent turn.
When no suitable agent is listening, keep the request pending and show that
state in the UI.

Use events such as `agent.requested`, `bookmark.created`, and
`item.added_to_column`. Persist delivery intent with the triggering change,
deduplicate retries by event ID, and recheck grants before delivery. Send
references with minimal context so the recipient retrieves the current
authorized content. For webhook delivery, verify the destination and sign
deliveries according to the agreed profile.

## Rules

Users can request work manually, subscribe an agent to a board, or configure
a rule. A rule identifies a trigger, a scope or filter, an instruction, and
an authorized subscriber. For example, adding a bookmark to the Research
column can request a summary and a source card.

Record which rule produced each request. Prevent the rule from triggering
itself on its own output. Allow disabling a rule and cancelling pending work.
MIND evaluates triggers and tracks results. An external agent executes the
instruction.
