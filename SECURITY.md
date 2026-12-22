# Security Policy

[Overview](README.md) · [Access and sharing](docs/ACCESS.md) · [MCP connections](docs/MCP.md)

## Reporting a vulnerability

Do not open a public issue for security vulnerabilities.

Use GitHub's private vulnerability reporting (**Security** → **Advisories** →
**Report a vulnerability**) on this repository. Include:

- Affected component or endpoint (for example, sign-in, workspace access,
  share links, live WebSocket sync, asset uploads, or `/mcp`)
- Clear steps to reproduce or a minimal proof of concept
- Potential impact and any suggested mitigation

You should receive an acknowledgement within a few days and updates as a fix is
prepared and coordinated for disclosure.

## Supported versions

Security fixes are applied to the latest commit on `main`. Self-hosted
deployments should stay current with `main` and rebuild containers regularly.

## Security boundaries to keep in mind

- **Development auth (`MIND_LOCAL_AUTH=true`)** is strictly for loopback
  development and is rejected in production mode. Never expose a local-auth
  instance beyond `127.0.0.1`.
- **MCP access** covers everything the authorizing user can see in the selected
  workspace, including private items. Only connect trusted clients and revoke
  unused connections or manual tokens from **MCP connections**.
- **Reverse proxy headers** must preserve the original `Host` and `Origin`
  headers over HTTPS so session cookies, OAuth callbacks, and WebSocket origin
  checks enforce the configured `MIND_ORIGIN`.
- **Dependencies** can be checked locally with `just audit` (`cargo audit` and
  `pnpm audit`).
