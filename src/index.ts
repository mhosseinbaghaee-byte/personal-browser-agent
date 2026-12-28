import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { click, closeBrowser, getText, navigate, screenshot, scrollPage, typeText } from "./browser.js";

const server = new McpServer({ name: "personal-browser-agent", version: "0.1.0" });

server.tool("browser_navigate", "Open a public HTTP or HTTPS webpage.",
  { url: z.string().url().describe("Complete public webpage URL") },
  async ({ url }) => ({ content: [{ type: "text", text: await navigate(url) }] })
);

server.tool("browser_get_text", "Read visible text from the current webpage.", {},
  async () => ({ content: [{ type: "text", text: await getText() }] })
);

server.tool("browser_click", "Click the first element matching a Playwright selector.",
  { selector: z.string().min(1) },
  async ({ selector }) => ({ content: [{ type: "text", text: await click(selector) }] })
);

server.tool("browser_type", "Fill an input or editable element matching a Playwright selector.",
  { selector: z.string().min(1), text: z.string() },
  async ({ selector, text }) => ({ content: [{ type: "text", text: await typeText(selector, text) }] })
);

server.tool("browser_scroll", "Scroll the current webpage vertically.",
  { deltaY: z.number().int().min(-5000).max(5000).default(700) },
  async ({ deltaY }) => ({ content: [{ type: "text", text: await scrollPage(deltaY) }] })
);

server.tool("browser_screenshot", "Capture a PNG screenshot of the current webpage.", {},
  async () => ({ content: [{ type: "image", data: (await screenshot()).toString("base64"), mimeType: "image/png" }] })
);

await server.connect(new StdioServerTransport());

const shutdown = async () => {
  await closeBrowser();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);