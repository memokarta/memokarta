# Accounts, workspaces, and sharing

[Overview](../README.md) · [Architecture](../ARCHITECTURE.md) · [Agent access](MCP.md)

The product starts with Google sign-in, invite-only registration, and private
or restricted boards inside shared workspaces. The detailed role matrix,
initial operator setup, and link defaults below are proposed starting policies.

## Sign-in and invitations

Use [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect)
for browser sign-in. Verify the provider response on the server. Associate
the verified issuer and subject with an internal user ID. Email is useful
for matching an invitation and can change over time.

- Start with invite-only registration. Provision the initial operator through
  an explicitly configured invitation. Avoid a public first-user setup path.
- Check admission before creating an account. Bind invitations to a verified
  address, give them an expiry, and allow revocation. Consume them once.
- Keep account admission distinct from organization membership. An organization
  invite can admit a new user and grant the specified role on acceptance.
  Signing in alone never joins an organization.
- Support open registration later through a deployment setting. Opening
  registration leaves workspace membership and content visibility unchanged.
- Create a personal workspace and home board once per user. Repeated sign-ins
  must return to the same account. Use revocable server-side sessions and
  secure browser cookies. Provide profile and session management.

## Workspace boundaries

A user has one personal workspace and can belong to multiple organizations.
Each organization owns a shared workspace and an infinite home board. Use
one workspace model for content, assets, search, revisions, connections, and
automation rules. Membership and ownership determine who can enter it.

An organization role sets the maximum permissions for content the member
can access. The following defaults assume the resource is visible and the
organization allows the operation.

| Capability | Owner | Admin | Editor | Viewer |
|---|:---:|:---:|:---:|:---:|
| Read visible content | Yes | Yes | Yes | Yes |
| Edit visible content | Yes | Yes | Yes | No |
| Connect an agent | Yes | Yes | Yes | No |
| Create a public link | Yes | Yes | Yes | No |
| Invite and manage members | Yes | Yes | No | No |
| Manage organization settings | Yes | Yes | No | No |
| Transfer ownership or delete the organization | Yes | No | No | No |

## Board visibility

- **Workspace** makes content available to members under their workspace role.
- **Restricted** limits access to named members with explicit grants.
- **Private** limits access to the creator. Organization administration alone
  does not expose private board contents.

Evaluate the current actor, workspace membership, resource visibility, and
requested action on every entry point. For delegated work, intersect those
rights with the agent's grant. A workspace ID or knowledge of an item URL
does not confer access.

Keep permissions separate from visual relationships. A link, backlink,
embedded preview, or placement on a second board cannot expand access to a
restricted item. Omit inaccessible titles, thumbnails, snippets, counts, and
attachments from search, exports, shared views, and agent context.

Recheck access on permission changes. Remove affected users from live rooms,
invalidate their scoped access, and stop affected subscriptions and queued
work. Membership removal must leave other workspaces intact.

## Public read-only links

A permitted user can create a revocable link for a board or document. A
recipient can view it without an account. The share dialog offers an explicit
choice to include nested boards, with a preview of the resulting scope.

Default to the selected resource alone. Including nested boards covers only
content the issuer can share. A private or restricted child requires a separate
authorization decision. Ordinary links to other items never make them public.
Check the share grant on each request, including asset downloads. Serve a
filtered read-only representation without edit history, live room access,
agent requests, or private metadata.

Revocation prevents future access through that link. It cannot recall copies
already downloaded by a recipient.

## Acceptance cases

1. An uninvited Google user cannot register while invitations are required.
   Replaying an accepted invite cannot add another member.
2. A viewer can open a shared board but cannot edit it through Connect,
   WebSockets, or an agent.
3. A private document referenced from a shared board stays absent from another
   member's search results, previews, and MCP context.
4. A public link excludes nested boards unless explicitly included. Revoking
   it also closes access to linked asset bytes through that grant.
5. Removing an editor from one organization ends their active editing session
   and agent access there. Their personal workspace remains available.
