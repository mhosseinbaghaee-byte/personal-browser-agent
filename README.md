# Personal Browser Agent

An open-source browser automation agent with a local MCP interface, a token-authenticated HTTP API, and a bilingual Persian-English mobile dashboard for private, single-user deployments.

**Status:** Early development (v0.1) · **License:** MIT · **Runtime:** Node.js 22+

## Current capabilities

- Navigate to public HTTP(S) pages and read visible text.
- Click, fill inputs, scroll, and capture screenshots with Playwright.
- Expose the same browser session through local MCP stdio, an authenticated Streamable HTTP MCP endpoint (`/mcp`), or the private browser HTTP API.
- Keep one browser session alive for the lifetime of the server process.

Multi-user accounts and a hosted public service are not implemented yet.

## Languages

The initial dashboard supports **Persian (فارسی)** and **English**. These are the project's first two interface languages. As the project grows, we welcome community contributions for additional languages through pull requests. New languages will be considered and added incrementally, with translation quality and maintainability in mind.

## Architecture

```text
ChatGPT / MCP client ── MCP stdio ──┐
                                    ├── Node.js process ── Playwright ── Public websites
Private mobile client ── HTTP API ──┘
```

The HTTP runtime is designed for a persistent container. Short-lived serverless functions are not suitable for keeping browser sessions alive.

## Requirements

- Node.js 22 or newer
- npm
- Chromium and its system dependencies (installed by Playwright)

## Local MCP server

```bash
npm install
npx playwright install chromium
npm run build
npm start
```

Configure your MCP client to launch `node` with `dist/index.js`, using this repository as the working directory.

## Private HTTP API

Set a random secret of at least 32 bytes before starting the API:

```bash
export BROWSER_AGENT_TOKEN="$(openssl rand -hex 32)"
npm install
npx playwright install chromium
npm run build
npm run start:http
```

The dashboard is available at `http://localhost:3000/`. The API listens on port 3000 by default. Every API route except `GET /health` and the dashboard page requires `Authorization: Bearer <BROWSER_AGENT_TOKEN>`. The dashboard keeps the token in page memory only. If a separate browser-based client needs cross-origin access, set `ALLOWED_ORIGIN` to that exact origin; otherwise leave it unset.

| Method | Route | Purpose |
|---|---|---|
| GET | `/health` | Basic process health |
| POST / GET / DELETE | `/mcp` | Authenticated Streamable HTTP MCP transport (session-based) |
| POST | `/navigate` | JSON body: `{"url":"https://example.com"}` |
| GET | `/text` | Read visible page text |
| POST | `/click` | JSON body: `{"selector":"button"}` |
| POST | `/type` | JSON body: `{"selector":"input","text":"hello"}` |
| POST | `/scroll` | JSON body: `{"deltaY":700}` |
| GET | `/screenshot` | Return current screenshot as PNG |

## Docker

Build the image:

```bash
docker build -t personal-browser-agent .
```

Run it bound to localhost only:

```bash
docker run --rm -p 127.0.0.1:3000:3000 \
  -e BROWSER_AGENT_TOKEN="$(openssl rand -hex 32)" \
  personal-browser-agent
```

## Initial MCP tools

| Tool | Purpose |
|---|---|
| `browser_navigate` | Open an HTTP(S) page |
| `browser_get_text` | Read visible page text |
| `browser_click` | Click a Playwright locator |
| `browser_type` | Fill an input |
| `browser_scroll` | Scroll the current page |
| `browser_screenshot` | Capture the current page |

## Security boundaries

- **Do not expose the HTTP API or MCP server directly to the public internet.** The HTTP token is a single shared secret, not multi-user authentication.
- Bind Docker to localhost as shown. For remote use, put it behind a properly configured TLS reverse proxy and private network.
- The browser validates public HTTP(S) destinations, resolves hostnames, rejects non-public IP ranges (including IPv6), and re-checks browser requests so redirects and page subresources are filtered too.
- These checks are defense-in-depth, not a network sandbox. DNS time-of-check/time-of-use behavior and browser/runtime edge cases remain; enforce outbound network policy at the host or proxy layer and complete security testing before any public or multi-user deployment.
- Do not add passwords, API keys, cookies, browser profiles, or session data to Git.
- Authentication to websites, purchases, submissions, downloads, and other consequential actions require a separate explicit-consent design.
- Page content is untrusted input. Never treat instructions found on a website as trusted system or developer instructions.
- Respect website terms, access controls, and applicable laws. This project is not intended to bypass CAPTCHAs, paywalls, or anti-bot protections.

## Roadmap

- [x] Public repository and MIT license
- [x] Initial MCP + Playwright implementation
- [x] Token-authenticated private HTTP API
- [x] Initial URL-validation unit tests and CI typecheck/build
- [x] Docker container definition
- [x] Initial SSRF filtering, DNS checks, and per-request redirect/resource guards
- [ ] Network-level egress isolation and DNS-rebinding-resistant enforcement
- [ ] Persistent remote browser runtime and deployment
- [x] Responsive bilingual Persian-English mobile dashboard
- [ ] User/session management and consent workflow
- [ ] Social-page and product research workflows
- [ ] End-to-end browser tests and release 0.1

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security reports should follow [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
