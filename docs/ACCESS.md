# Accounts, workspaces, and sharing

[Overview](../README.md) · [Architecture](../ARCHITECTURE.md) · [MCP connections](MCP.md)

Production uses Google sign-in and invite-only registration by default.
Every user has a personal workspace and can join organizations with
independent roles.

## Sign-in and invitations

The [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect)
callback verifies the provider response on the server. A MemoKarta user has a
stable ID. A separate identity links the issuer and subject to that user.
Only one Google identity can be linked to an account. A verified email change
updates the contact address. Matching email alone never joins two accounts.

- Set `MIND_OPERATORS` to a comma-separated list of email addresses that can
  register without an invitation. This grants no access to other workspaces.
- Owners and admins create a link for a verified email and role, then share it
  manually. The link expires in seven days. It can be revoked and works once.
  Reissuing a link invalidates the previous one.
- Keep account admission distinct from organization membership. An organization
  invite can admit a new user and grant the specified role on acceptance.
  Signing in alone never joins an organization.
- `MIND_OPEN_REGISTRATION=true` allows registration without changing
  workspace membership or content visibility.
- Create a personal workspace and home board once per user. Repeated sign-ins
  must return to the same account. Use revocable server-side sessions and
  secure browser cookies. Users can inspect and end sessions in account settings.
- Development accounts require `MIND_LOCAL_AUTH=true` with both the listener
  and browser origin on loopback. Production rejects this mode.

## Workspace boundaries

A user has one personal workspace and can belong to multiple organizations.
Each organization owns a shared workspace and an infinite home board.
Content, assets, search, revisions, and MCP connections all belong to a
workspace. Membership and ownership determine who can enter it.

An organization role sets the maximum permissions for content the member
can access. The following defaults assume the resource is visible and the
organization allows the operation.

| Capability | Owner | Admin | Editor | Viewer |
|---|:---:|:---:|:---:|:---:|
| Read visible content | Yes | Yes | Yes | Yes |
| Edit visible content | Yes | Yes | Yes | No |
| Authorize an MCP client | Yes | Yes | Yes | No |
| Create a public link | Yes | Yes | Yes | No |
| Invite and manage members | Yes | Yes | No | No |
| Manage organization settings | Yes | Yes | No | No |
| Transfer ownership or delete the organization | Yes | No | No | No |

## MCP access

Open the workspace menu and choose **MCP connections** to manage your own
connections. An owner, admin, or editor can authorize a client, even if they
only grant it read access. Viewers cannot issue tokens or authorize a client.

Each connection can read everything you can see in its workspace, including
your private documents. Choosing a board or naming a collection in a client
does not narrow that access. You can grant content editing and file uploads
separately. See [MCP permissions](MCP.md#permissions-and-disconnection).

Use **Disconnect** under **My connections** to revoke one connection.
Removing a member or changing their role to viewer revokes all their MCP
connections in that workspace. Their connections in other workspaces stay
active.

## Board and item visibility

The creator can change visibility for an item other than the workspace
home board.

- Choose **Workspace members** to allow access under each member's role.
- Choose **Selected members** to share with specific people in the workspace.
- Choose **Only me** to keep the item private. Organization administration
  alone does not expose private board contents.

MemoKarta checks workspace membership and access to the item and its parent
boards. For MCP calls, it also checks the connection's workspace and granted
scopes. An item URL alone cannot grant access.

A link, backlink, or placement on a second board cannot expand access to a
restricted item. When visibility changes, browser sessions recheck access.
MCP subscriptions check visibility before sending updates, so a client
losing access to one item can still follow other visible items.

## Public read-only links

A permitted user can create a revocable link for a board or document. A
recipient can view it without an account. The share dialog offers an explicit
choice to include nested boards, with a preview of the resulting scope.

By default a board link includes its own placed cards and documents.
Nested boards require explicit inclusion. Private and restricted children
and references owned by other boards are excluded. Restricting an item
revokes public links issued for it or its descendants. Ordinary links to
other items never make them public.

MemoKarta checks the share grant on each request, including asset downloads.
Visitors see a filtered read-only view without edit history, live room
access, or private metadata. A public link cannot authorize an MCP connection.

Revocation prevents future access through that link. It cannot recall copies
already downloaded by a recipient.

## Acceptance cases

1. An uninvited Google user cannot register while invitations are required.
   Replaying an accepted invite cannot add another member.
2. A viewer can open a shared board but cannot edit it through Connect or
   WebSockets. The workspace is absent from the MCP authorization choices.
3. A private document referenced from a shared board stays absent from another
   member's search results, previews, and MCP context.
4. A public link excludes nested boards unless explicitly included. Revoking
   it also closes access to linked asset bytes through that grant.
5. Removing an editor from one organization ends their active editing session
   and MCP access there. Their personal workspace remains available.
