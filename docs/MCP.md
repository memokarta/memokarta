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

Every connection has `knowledge:read` for everything the user can see in
one workspace, including private items. Optional scopes are `knowledge:write`,
`assets:write`, `requests:manage`, and `automations:manage`. File downloads use
read access. Uploads require the file scope.

OAuth uses authorization codes with S256 PKCE. The resource parameter is the
absolute MCP URL. Access tokens last one hour and refresh tokens rotate on
use with a 30-day renewal window. Reusing an old refresh token revokes the
connection. Clients without OAuth can use a manual 90-day Bearer token from
the Agents panel. Disconnecting stops the rules, cancels assigned unfinished
work and preserves completed results.

## Tool design

Start with `get_workspace` and use `search` with `kind: "board"` to find
boards. `tools/list` reflects the granted scopes. Clients can read item
resources at `mind://item/<id>` and files at `mind://asset/<id>`.

| Intent | Tools |
|---|---|
| Discover and search | `get_workspace`, `search` |
| Inspect knowledge | `get_item`, `get_board`, `get_collection` |
| Create and edit | `create_item`, `update_item`, `edit_collection` |
| Place, move, remove and connect | `apply_changes` |
| Upload files | `upload_asset` |
| Inspect and recover revisions | `get_history`, `restore_revision` |
| Handle requests | `list_requests`, `claim_request`, `resolve_request` |
| Configure automation | `list_rules`, `create_rule`, `disable_rule` |

Use `create_item` with `kind: "board"` for a nested board. Omit coordinates
to place an item beside the existing cards. Use `apply_changes` for a single
transaction containing multiple placements and connections. Reuse an
`operation_id` UUID when retrying the same creation or batch. Read the
latest version before `update_item` or `restore_revision`. Replacing a
document's text also replaces its rich formatting and inline references.

## From a selection to a request

Suppose a user selects three cards and asks an agent to compare the sources.
MIND saves the instruction with the board ID, version, selected placement
IDs, and any selected text. The user can include a screenshot of the visible
selection.

Save the request before notifying subscribers. A connected agent can claim
the request, read current context, add a comparison document beside the
selection, and resolve the request with a link to the result. Compare the
captured version to the current board before editing. A request disappears
from the agent's queue if a selected placement is removed or inaccessible.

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

MIND supports live resource updates via `subscriptions/listen` and polling
for `agent.requested` through `events/list` and `events/poll`. Supply
`board_id` in the event arguments. The first poll returns a cursor. Save
each new cursor and use `list_requests` to pick up earlier pending work.
Events carry the board and request IDs. Claim the request before acting.
Delivery through host-specific webhooks is outside this interface.

## Rules

Users can request work manually, subscribe an agent to a board, or configure
a rule. A rule identifies a trigger, a scope or filter, an instruction, and
an authorized subscriber. For example, adding a bookmark to the Research
column can request a summary and a source card.

For each rule choose **Only mine** or **Everyone on this board**. Rules
respond to visible human additions and moves into the chosen destination.
Agent edits never trigger another request. A rule queues work in the same
transaction as the triggering edit. An external agent executes the instruction.
