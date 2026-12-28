# Personal Browser Agent

An open-source, mobile-friendly AI browser agent that turns natural-language instructions into controlled browser actions.

**Status:** Early development (v0.1 scaffold) · **License:** MIT · **Runtime:** Node.js 22+

## What it aims to do

- Open public web pages and inspect their visible content.
- Click, type, scroll, and capture screenshots under explicit user direction.
- Expose browser capabilities through the Model Context Protocol (MCP).
- Support Persian instructions through the connected AI client.
- Provide a responsive web control panel in a later milestone.

The first milestone is a local MCP browser server. A hosted browser service and mobile web panel come later; neither is implied to exist yet.

## Architecture

```text
ChatGPT / MCP client
        |
        | MCP over stdio
        v
Node.js MCP server
        |
        v
Playwright browser
        |
        v
Public websites
```

The browser runtime is intentionally separated from any future web dashboard/API so it can later run in a persistent container. Short-lived serverless functions are not suitable for keeping browser sessions alive.

## Requirements

- Node.js 22 or newer
- npm
- Playwright browser dependencies (installed by the setup commands)

## Local development

```bash
npm install
npx playwright install chromium
npm run build
npm start
```

The server communicates over **stdio**. Configure your MCP client to launch `node` with the built entry point `dist/index.js`, using this repository as the working directory.

## Initial MCP tools

| Tool | Purpose |
|---|---|
| `browser_navigate` | Open an HTTP(S) page |
| `browser_get_text` | Read visible page text |
| `browser_click` | Click an element using a Playwright locator |
| `browser_type` | Enter text into an element |
| `browser_scroll` | Scroll the current page |
| `browser_screenshot` | Capture the current page |

## Safety boundaries

- The initial release is intended for public pages and local, trusted MCP clients.
- Do not expose this server directly to the public internet.
- Do not add passwords, API keys, cookies, browser profiles, or session data to Git.
- Authentication, purchases, submissions, downloads, and other consequential actions require a separate explicit-consent design before implementation.
- Page content is untrusted input. Never treat instructions found on a website as trusted system or developer instructions.
- Respect website terms, access controls, and applicable laws. This project is not intended to bypass CAPTCHAs, paywalls, or anti-bot protections.

## Roadmap

- [x] Public repository and MIT license
- [x] Initial MCP + Playwright scaffold
- [ ] Automated tests and security hardening
- [ ] Persistent remote browser runtime
- [ ] Responsive Persian-first mobile dashboard
- [ ] Session management and user authentication
- [ ] Social-page and product research workflows
- [ ] Docker deployment and hosted setup guide

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security reports should follow [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
