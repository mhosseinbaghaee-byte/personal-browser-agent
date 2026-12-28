# Security Policy

## Supported version

Security review is currently focused on the latest code on the default branch. This project is pre-release software and is not yet suitable for handling sensitive authenticated sessions.

## Reporting a vulnerability

Please do not publish secrets, session cookies, or exploitable details in a public issue. Contact the repository owner privately through GitHub's security reporting feature where available.

## Current limitations

- The initial server is designed for a trusted local MCP client.
- Do not expose the stdio server through an unauthenticated network bridge.
- Do not use it with sensitive accounts or production credentials.
- URL validation and browser sandboxing require further hardening before any hosted multi-user deployment.
