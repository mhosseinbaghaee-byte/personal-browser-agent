# Security Policy

## Supported version

Security review is currently focused on the latest code on the default branch. This project is pre-release software and is not suitable for sensitive authenticated sessions or public multi-user hosting.

## Reporting a vulnerability

Please do not publish secrets, session cookies, or exploitable details in a public issue. Contact the repository owner privately through GitHub's security reporting feature where available.

## Current limitations

- The MCP stdio server is intended for a trusted local MCP client.
- The HTTP API uses one shared Bearer token. It is not a multi-user identity or session system.
- Keep the HTTP API on localhost or a private network. Do not expose it directly to the public internet.
- URL filtering is incomplete SSRF protection. DNS rebinding, IPv6 edge cases, redirects, and browser network isolation still require hardening.
- Do not use the project with sensitive accounts, production credentials, or consequential actions.
