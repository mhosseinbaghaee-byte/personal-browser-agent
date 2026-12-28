import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { click, closeBrowser, getText, navigate, screenshot, scrollPage, typeText } from "./browser.js";
import { createMcpServer } from "./mcp-server.js";

const token = process.env.BROWSER_AGENT_TOKEN ?? "";
if (Buffer.byteLength(token, "utf8") < 32) {
  throw new Error("BROWSER_AGENT_TOKEN must be set to a random secret of at least 32 bytes.");
}

const port = Number.parseInt(process.env.PORT ?? "3000", 10);
const allowedOrigin = process.env.ALLOWED_ORIGIN;
const dashboardHtml = readFile(new URL("../public/index.html", import.meta.url));
const maxBodyBytes = 32 * 1024;
const rateWindowMs = 60_000;
const rateLimit = 120;
const requests = new Map<string, { startedAt: number; count: number }>();
const mcpSessions = new Map<string, { transport: StreamableHTTPServerTransport; lastActive: number }>();
const maxMcpSessions = 8;
const mcpSessionIdleMs = 30 * 60 * 1000;

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(JSON.stringify(value));
}

function authorized(req: IncomingMessage): boolean {
  const header = req.headers.authorization ?? "";
  if (!header.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(header.slice(7), "utf8");
  const expected = Buffer.from(token, "utf8");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function checkRateLimit(req: IncomingMessage): boolean {
  const ip = req.socket.remoteAddress ?? "unknown";
  const now = Date.now();
  const entry = requests.get(ip);
  if (!entry || now - entry.startedAt >= rateWindowMs) {
    requests.set(ip, { startedAt: now, count: 1 });
    return true;
  }
  entry.count += 1;
  return entry.count <= rateLimit;
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const contentType = req.headers["content-type"]?.split(";")[0].trim();
  if (contentType !== "application/json") throw new Error("Content-Type must be application/json.");
  const declaredLength = Number(req.headers["content-length"] ?? 0);
  if (declaredLength > maxBodyBytes) throw new Error("Request body is too large.");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += part.length;
    if (size > maxBodyBytes) throw new Error("Request body is too large.");
    chunks.push(part);
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Request body must be a JSON object.");
  return parsed as Record<string, unknown>;
}

function requiredString(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== "string" || value.length === 0) throw new Error(`'${key}' must be a non-empty string.`);
  return value;
}


async function handleMcpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const now = Date.now();
  for (const [id, session] of mcpSessions) {
    if (now - session.lastActive > mcpSessionIdleMs) {
      mcpSessions.delete(id);
      await session.transport.close();
    }
  }

  const header = req.headers["mcp-session-id"];
  const sessionId = typeof header === "string" ? header : undefined;
  let session = sessionId ? mcpSessions.get(sessionId) : undefined;
  if (sessionId && !session) {
    sendJson(res, 404, { error: "MCP session not found or expired." });
    return;
  }

  let body: Record<string, unknown> | undefined;
  if (req.method === "POST") body = await readJson(req);

  if (!session) {
    if (req.method !== "POST" || body?.jsonrpc !== "2.0" || body?.method !== "initialize") {
      sendJson(res, 400, { error: "A new MCP session must begin with an initialize request." });
      return;
    }
    if (mcpSessions.size >= maxMcpSessions) {
      sendJson(res, 503, { error: "MCP session limit reached. Retry after an inactive session expires." });
      return;
    }

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (id) => {
        mcpSessions.set(id, { transport, lastActive: Date.now() });
      }
    });
    transport.onclose = () => {
      const id = transport.sessionId;
      if (id) mcpSessions.delete(id);
    };
    await createMcpServer().connect(transport);
    session = { transport, lastActive: Date.now() };
  }

  session.lastActive = Date.now();
  await session.transport.handleRequest(req, res, body);
}

const server = createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin) {
    const host = req.headers.host ?? "";
    const sameOrigin = origin === `http://${host}` || origin === `https://${host}`;
    const configuredOrigin = Boolean(allowedOrigin && origin === allowedOrigin);
    if (!sameOrigin && !configuredOrigin) {
      sendJson(res, 403, { error: "Origin is not allowed." });
      return;
    }
    if (configuredOrigin) {
      res.setHeader("access-control-allow-origin", allowedOrigin!);
      res.setHeader("vary", "Origin");
    }
    res.setHeader("access-control-allow-headers", "Authorization, Content-Type");
    res.setHeader("access-control-allow-methods", "GET, POST, DELETE, OPTIONS");
  }

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const path = new URL(req.url ?? "/", "http://localhost").pathname;
  if (req.method === "GET" && (path === "/" || path === "/app")) {
    const html = await dashboardHtml;
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' blob:; base-uri 'none'; frame-ancestors 'none'"
    });
    res.end(html);
    return;
  }

  if (req.method === "GET" && path === "/health") {
    sendJson(res, 200, { status: "ok", service: "personal-browser-agent" });
    return;
  }

  if (!authorized(req)) {
    sendJson(res, 401, { error: "A valid Bearer token is required." });
    return;
  }
  if (!checkRateLimit(req)) {
    sendJson(res, 429, { error: "Rate limit exceeded. Try again shortly." });
    return;
  }

  try {
    if (path === "/mcp") {
      await handleMcpRequest(req, res);
      return;
    }
    if (req.method === "GET" && path === "/text") {
      sendJson(res, 200, { text: await getText() });
      return;
    }
    if (req.method === "GET" && path === "/screenshot") {
      const image = await screenshot();
      res.writeHead(200, { "content-type": "image/png", "content-length": image.length, "cache-control": "no-store", "x-content-type-options": "nosniff" });
      res.end(image);
      return;
    }

    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Method not allowed." });
      return;
    }

    const body = await readJson(req);
    if (path === "/navigate") {
      sendJson(res, 200, { result: await navigate(requiredString(body, "url")) });
    } else if (path === "/click") {
      sendJson(res, 200, { result: await click(requiredString(body, "selector")) });
    } else if (path === "/type") {
      sendJson(res, 200, { result: await typeText(requiredString(body, "selector"), requiredString(body, "text")) });
    } else if (path === "/scroll") {
      const deltaY = body.deltaY ?? 700;
      if (typeof deltaY !== "number" || !Number.isInteger(deltaY) || deltaY < -5000 || deltaY > 5000) {
        throw new Error("'deltaY' must be an integer between -5000 and 5000.");
      }
      sendJson(res, 200, { result: await scrollPage(deltaY) });
    } else {
      sendJson(res, 404, { error: "Route not found." });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected server error.";
    const status = /must be|too large|Content-Type|JSON object/.test(message) ? 400 : 502;
    sendJson(res, status, { error: message });
  }
});

server.listen(port, "0.0.0.0", () => {
  process.stdout.write(`Personal Browser Agent HTTP API listening on port ${port}.\\n`);
});

async function shutdown(): Promise<void> {
  server.close();
  await Promise.all([...mcpSessions.values()].map((session) => session.transport.close()));
  mcpSessions.clear();
  await closeBrowser();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
