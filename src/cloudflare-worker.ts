import { acquire, connect } from "@cloudflare/playwright";
type BrowserInstance = Awaited<ReturnType<typeof connect>>;
type BrowserContext = Awaited<ReturnType<BrowserInstance["newContext"]>>;
type BrowserPage = Awaited<ReturnType<BrowserContext["newPage"]>>;
type BrowserRoute = Parameters<Parameters<BrowserPage["route"]>[1]>[0];
type BrowserSocketRoute = Parameters<Parameters<BrowserContext["routeWebSocket"]>[1]>[0];

interface BrowserRunBinding {
  closeSession(sessionId: string): Promise<unknown>;
  getLiveView(sessionId: string, options?: { mode?: "devtools" | "tab" | "full"; expiresInMs?: number }): Promise<{ devtoolsFrontendUrl: string }>;
}
interface Env {
  BROWSER: Parameters<typeof connect>[0] & BrowserRunBinding;
  BROWSER_SESSIONS: DurableObjectNamespace;
  ASSETS: { fetch(request: Request): Promise<Response> };
  BROWSER_AGENT_TOKEN: string;
}
interface DurableObjectNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}
interface DurableObjectStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  setAlarm(time: number | Date): Promise<void>;
  getAlarm(): Promise<number | null>;
  delete(key: string): Promise<boolean>;
}
interface DurableObjectState { storage: DurableObjectStorage }
interface BrowserCommand { action: string; url?: string; selector?: string; text?: string; deltaY?: number; x?: number; y?: number }

const DAILY_BROWSER_BUDGET_MS = 8 * 60 * 1000;
const IDLE_TIMEOUT_MS = 120_000;
const MAX_REQUEST_BODY = 32_768;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}
function isPublicIPv4(ip: string): boolean {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a,b,c] = p;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && (b === 0 || (b === 88 && c === 99) || b === 168)) return false;
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  if (a === 255) return false;
  return true;
}
function ipv6Value(input: string): bigint | null {
  let s = input.toLowerCase();
  if (s.includes(".")) {
    const at = s.lastIndexOf(":");
    const v4 = s.slice(at + 1);
    const p = v4.split(".").map(Number);
    if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    s = s.slice(0, at) + ":" + ((p[0] << 8) | p[1]).toString(16) + ":" + ((p[2] << 8) | p[3]).toString(16);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null;
  const groups = [...left, ...Array(missing).fill("0"), ...right];
  if (groups.length !== 8 || groups.some((x) => !/^[0-9a-f]{1,4}$/.test(x))) return null;
  return groups.reduce((v, x) => (v << 16n) | BigInt("0x" + x), 0n);
}
function isPublicIPv6(ip: string): boolean {
  const n = ipv6Value(ip);
  if (n === null || (n >> 125n) !== 1n) return false; // global unicast 2000::/3 only
  const first32 = n >> 96n, first16 = n >> 112n;
  if ((first32 >= 0x20010000n && first32 <= 0x200101ffn) || first32 === 0x20010db8n) return false;
  if (first16 === 0x2002n || first16 === 0x3fffn) return false;
  if ((n >> 32n) === 0xffffn) {
    const v = Number(n & 0xffffffffn);
    return isPublicIPv4([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255].join("."));
  }
  return true;
}
const GUARDED_PLATFORM_ROOTS = [
  "instagram.com", "cdninstagram.com", "facebook.com", "fbcdn.net", "fbsbx.com",
  "youtube.com", "youtube-nocookie.com", "google.com", "googlevideo.com", "ytimg.com",
  "gstatic.com", "googleusercontent.com", "googleapis.com", "ggpht.com", "youtu.be",
  "tiktok.com", "tiktokcdn.com", "tiktokv.com", "byteoversea.com",
  "reddit.com", "redd.it", "redditmedia.com", "redditstatic.com",
  "x.com", "twitter.com", "twimg.com", "t.co",
  "linkedin.com", "licdn.com", "pinterest.com", "pinimg.com",
  "twitch.tv", "ttvnw.net"
];
const SITE_ALLOWED_DOMAINS: Record<string, string[]> = {
  "instagram.com": ["instagram.com", "*.instagram.com", "cdninstagram.com", "*.cdninstagram.com", "facebook.com", "*.facebook.com", "fbcdn.net", "*.fbcdn.net", "fbsbx.com", "*.fbsbx.com"],
  "youtube.com": ["youtube.com", "*.youtube.com", "youtube-nocookie.com", "*.youtube-nocookie.com", "google.com", "*.google.com", "googlevideo.com", "*.googlevideo.com", "ytimg.com", "*.ytimg.com", "gstatic.com", "*.gstatic.com", "googleusercontent.com", "*.googleusercontent.com", "googleapis.com", "*.googleapis.com", "ggpht.com", "*.ggpht.com", "youtu.be", "*.youtu.be"],
  "tiktok.com": ["tiktok.com", "*.tiktok.com", "tiktokcdn.com", "*.tiktokcdn.com", "tiktokv.com", "*.tiktokv.com", "byteoversea.com", "*.byteoversea.com"],
  "reddit.com": ["reddit.com", "*.reddit.com", "redd.it", "*.redd.it", "redditmedia.com", "*.redditmedia.com", "redditstatic.com", "*.redditstatic.com"],
  "x.com": ["x.com", "*.x.com", "twitter.com", "*.twitter.com", "twimg.com", "*.twimg.com", "t.co", "*.t.co"],
  "twitter.com": ["x.com", "*.x.com", "twitter.com", "*.twitter.com", "twimg.com", "*.twimg.com", "t.co", "*.t.co"],
  "linkedin.com": ["linkedin.com", "*.linkedin.com", "licdn.com", "*.licdn.com"],
  "pinterest.com": ["pinterest.com", "*.pinterest.com", "pinimg.com", "*.pinimg.com"],
  "twitch.tv": ["twitch.tv", "*.twitch.tv", "ttvnw.net", "*.ttvnw.net"]
};
function allowedDomainsForSite(root: string): string[] {
  return SITE_ALLOWED_DOMAINS[root] ?? [root, "*." + root];
}
function matchesAllowedSiteHost(root: string, hostname: string): boolean {
  const host = hostname.toLowerCase();
  return allowedDomainsForSite(root).some((pattern) => {
    if (pattern.startsWith("*.")) {
      const suffix = pattern.slice(1);
      return host.endsWith(suffix) && host !== pattern.slice(2);
    }
    return host === pattern;
  });
}
function browserGuardrailDomain(hostname: string): string {
  const host = hostname.toLowerCase();
  if (host === "youtu.be" || host.endsWith(".youtu.be")) return "youtube.com";
  if (host === "redd.it" || host.endsWith(".redd.it")) return "reddit.com";
  if (host === "twitter.com" || host.endsWith(".twitter.com")) return "x.com";
  return GUARDED_PLATFORM_ROOTS.find((root) => host === root || host.endsWith("." + root)) ?? host;
}
function validateUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error("Invalid URL."); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Only HTTP and HTTPS URLs are allowed.");
  if (u.username || u.password) throw new Error("URLs with embedded credentials are blocked.");
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || !host.includes(".") && !/^\d/.test(host)) throw new Error("Local hostnames are blocked.");
  if (/^\d+(\.\d+){3}$/.test(host) || host.includes(":")) throw new Error("IP-literal URLs are not supported; use a public hostname.");
  return u;
}
const dnsCache = new Map<string, { expires: number; safe: boolean }>();
async function assertPublicHost(hostname: string): Promise<void> {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (/^\d+(\.\d+){3}$/.test(host)) {
    if (!isPublicIPv4(host)) throw new Error("A private or reserved IPv4 destination was blocked.");
    return;
  }
  if (host.includes(":")) {
    if (!isPublicIPv6(host)) throw new Error("A private or reserved IPv6 destination was blocked.");
    return;
  }
  const cached = dnsCache.get(host);
  if (cached && cached.expires > Date.now()) {
    if (!cached.safe) throw new Error("A hostname resolving to a non-public IP was blocked.");
    return;
  }
  const answers: string[] = [];
  for (const type of ["A", "AAAA"]) {
    const response = await fetch("https://cloudflare-dns.com/dns-query?name=" + encodeURIComponent(host) + "&type=" + type, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(4000) });
    if (!response.ok) throw new Error("Could not validate the destination hostname.");
    const body = await response.json() as { Answer?: Array<{ data?: string; type?: number }> };
    for (const answer of body.Answer ?? []) if (answer.data && (answer.type === 1 || answer.type === 28)) answers.push(answer.data);
  }
  const safe = answers.length > 0 && answers.every((ip) => ip.includes(":") ? isPublicIPv6(ip) : isPublicIPv4(ip));
  dnsCache.set(host, { safe, expires: Date.now() + 30_000 });
  if (!safe) throw new Error("A hostname resolving to a local, private, or reserved IP was blocked.");
}

async function readLimitedText(request: Request, limit: number): Promise<string> {
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > limit) throw new Error("Request body too large.");
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        throw new Error("Request body too large.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

export class BrowserSession {
  private browser?: BrowserInstance;
  private context?: BrowserContext;
  private page?: BrowserPage;
  private allowedDomain?: string;
  private sessionId?: string;
  private contextGuarded = false;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private state: DurableObjectState, private env: Env) {}

  async fetch(request: Request): Promise<Response> {
    const run = this.queue.then(() => this.execute(request));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async closeCurrentBrowser(): Promise<void> {
    const sessionId = this.sessionId ?? await this.state.storage.get<string>("browserSessionId");
    if (this.browser) await this.browser.close().catch(() => undefined);
    if (sessionId) await this.env.BROWSER.closeSession(sessionId).catch(() => undefined);
    await this.state.storage.delete("browserSessionId");
    this.browser = undefined;
    this.context = undefined;
    this.page = undefined;
    this.sessionId = undefined;
    this.contextGuarded = false;
  }

  private async getPage(requestedHost?: string): Promise<BrowserPage> {
    const storedDomain = await this.state.storage.get<string>("allowedDomain");
    const nextDomain = requestedHost ? browserGuardrailDomain(requestedHost) : this.allowedDomain ?? storedDomain;
    if (!nextDomain) throw new Error("Open a website first.");
    if (this.allowedDomain && this.allowedDomain !== nextDomain) await this.closeCurrentBrowser();
    if (this.browser && !this.browser.isConnected()) {
      this.browser = undefined;
      this.context = undefined;
      this.page = undefined;
      this.contextGuarded = false;
    }

    this.allowedDomain = nextDomain;
    await this.state.storage.put("allowedDomain", nextDomain);

    if (!this.browser) {
      let sessionId = this.sessionId ?? await this.state.storage.get<string>("browserSessionId");
      if (sessionId) {
        try {
          this.browser = await connect(this.env.BROWSER, sessionId);
          this.sessionId = sessionId;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const normalized = message.toLowerCase();
          const sessionIsGone =
            /\\b404\\b/.test(normalized) ||
            normalized.includes("session not found") ||
            normalized.includes("session expired") ||
            normalized.includes("unknown session") ||
            normalized.includes("invalid session id");
          // Do not discard a stored session for transient failures (especially 429).
          // Doing so turns every retry into a fresh Browser Run allocation.
          if (!sessionIsGone) throw error;
          await this.state.storage.delete("browserSessionId");
          this.sessionId = undefined;
          sessionId = undefined;
        }
      }
      if (!this.browser) {
        const session = await acquire(this.env.BROWSER, {
          keep_alive: IDLE_TIMEOUT_MS,
          guardrails: {
            allowedDomains: allowedDomainsForSite(nextDomain),
            allowedDomainSets: ["common-cdns"]
          }
        } as never);
        this.sessionId = session.sessionId;
        await this.state.storage.put("browserSessionId", session.sessionId);
        this.browser = await connect(this.env.BROWSER, session.sessionId);
      }
      this.context = this.browser.contexts()[0] ?? await this.browser.newContext({ serviceWorkers: "block" });
      this.page = this.context.pages()[0] ?? await this.context.newPage();
      this.contextGuarded = false;
    }
    if (!this.context) this.context = this.browser!.contexts()[0] ?? await this.browser!.newContext({ serviceWorkers: "block" });
    if (!this.contextGuarded) {
      await this.context.route("**/*", async (route: BrowserRoute) => {
        try {
          const request = route.request();
          const initialUrl = request.url();
          if (/^(data|blob|about):/i.test(initialUrl)) return route.continue();
          const current = validateUrl(initialUrl);
          const method = request.method().toUpperCase();
          const previousRequest = request.redirectedFrom();
          if (previousRequest) {
            const previousUrl = validateUrl(previousRequest.url());
            const sessionRoot = this.allowedDomain ?? browserGuardrailDomain(previousUrl.hostname);
            const sameOrigin = previousUrl.origin === current.origin;
            const allowedFamilyRedirect = matchesAllowedSiteHost(sessionRoot, previousUrl.hostname) && matchesAllowedSiteHost(sessionRoot, current.hostname);
            if ((!sameOrigin && !allowedFamilyRedirect) || previousUrl.protocol !== current.protocol) {
              throw new Error("Redirects outside the approved host family are blocked. Navigate to the destination directly.");
            }
            if (!["GET", "HEAD"].includes(previousRequest.method().toUpperCase()) || !["GET", "HEAD"].includes(method)) {
              throw new Error("Redirects for non-GET/HEAD requests are blocked.");
            }
          }
          await assertPublicHost(current.hostname);
          return await route.continue();
        } catch {
          await route.abort("blockedbyclient");
        }
      });
      await this.context.routeWebSocket("**/*", async (socket: BrowserSocketRoute) => {
        try {
          const socketUrl = new URL(socket.url());
          if (socketUrl.protocol !== "ws:" && socketUrl.protocol !== "wss:") throw new Error("Unsupported WebSocket protocol.");
          const destination = new URL(socketUrl.toString());
          destination.protocol = socketUrl.protocol === "wss:" ? "https:" : "http:";
          const validated = validateUrl(destination.toString());
          if (!this.allowedDomain || !matchesAllowedSiteHost(this.allowedDomain, validated.hostname)) throw new Error("WebSocket host is outside the approved host family.");
          await assertPublicHost(validated.hostname);
          socket.connectToServer();
        } catch {
          await socket.close({ code: 1008, reason: "WebSocket destination blocked by browser security policy." });
        }
      });
      this.contextGuarded = true;
    }
    if (!this.page || this.page.isClosed()) this.page = await this.context.newPage();
    await this.page.setViewportSize({ width: 390, height: 844 });
    return this.page;
  }

  private async getLiveViewUrl(): Promise<string> {
    const sessionId = this.sessionId ?? await this.state.storage.get<string>("browserSessionId");
    if (!sessionId) throw new Error("Open a website before requesting Live View.");
    const view = await this.env.BROWSER.getLiveView(sessionId, { mode: "full", expiresInMs: 300_000 });
    return view.devtoolsFrontendUrl;
  }

  private async execute(request: Request): Promise<Response> {
    const today = new Date().toISOString().slice(0, 10);
    const usage = await this.state.storage.get<{ day: string; usedMs: number; lastUsed: number }>("usage") ?? { day: today, usedMs: 0, lastUsed: 0 };
    const now = Date.now();
    const idleSinceLastUse = usage.day === today && usage.lastUsed > 0 ? Math.min(Math.max(0, now - usage.lastUsed), IDLE_TIMEOUT_MS) : 0;
    const used = usage.day === today ? usage.usedMs + idleSinceLastUse : 0;
    if (used >= DAILY_BROWSER_BUDGET_MS) return json({ error: "Daily free browser budget reached (8 minutes). Try again after the UTC day resets." }, 429);
    let command: BrowserCommand;
    try {
      const raw = await readLimitedText(request, MAX_REQUEST_BODY);
      command = JSON.parse(raw) as BrowserCommand;
    } catch { return json({ error: "Invalid JSON request." }, 400); }

    const started = Date.now();
    await this.state.storage.setAlarm(Date.now() + IDLE_TIMEOUT_MS);
    try {
      const requestedHost = command.action === "navigate" && command.url ? validateUrl(command.url).hostname : undefined;
      const page = await this.getPage(requestedHost);
      let result: unknown;
      switch (command.action) {
        case "navigate": {
          if (!command.url) throw new Error("url is required.");
          const url = validateUrl(command.url);
          await assertPublicHost(url.hostname);
          const response = await page.goto(url.toString(), { waitUntil: "domcontentloaded", timeout: 20_000 });
          result = { url: page.url(), title: await page.title(), status: response?.status() ?? null };
          break;
        }
        case "text": result = { text: (await page.locator("body").innerText({ timeout: 10_000 })).slice(0, 30_000), url: page.url(), title: await page.title() }; break;
        case "click":
          if (!command.selector) throw new Error("selector is required.");
          await page.locator(command.selector).first().click({ timeout: 10_000 });
          result = { result: "Clicked " + command.selector, url: page.url() }; break;
        case "type":
          if (!command.selector || typeof command.text !== "string") throw new Error("selector and text are required.");
          await page.locator(command.selector).first().fill(command.text, { timeout: 10_000 });
          result = { result: "Entered text into " + command.selector }; break;
        case "scroll": {
          const delta = command.deltaY ?? 700;
          if (!Number.isInteger(delta) || delta < -5000 || delta > 5000) throw new Error("deltaY must be an integer from -5000 to 5000.");
          await page.mouse.wheel(0, delta);
          result = { result: "Scrolled by " + delta + " pixels." }; break;
        }
        case "tap": {
          const x = command.x, y = command.y;
          if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 390 || y < 0 || y > 844) throw new Error("Tap coordinates must be within the 390x844 browser viewport.");
          await page.mouse.click(x, y);
          result = { result: "Tapped at " + Math.round(x) + ", " + Math.round(y), url: page.url() }; break;
        }
        case "typeFocused": {
          if (typeof command.text !== "string" || command.text.length > 4000) throw new Error("Text must be a string of at most 4000 characters.");
          await page.keyboard.insertText(command.text);
          result = { result: "Text entered into the focused page element." }; break;
        }
        case "back": await page.goBack({ waitUntil: "domcontentloaded", timeout: 15000 }).catch(() => null); result = { url: page.url() }; break;
        case "forward": await page.goForward({ waitUntil: "domcontentloaded", timeout: 15000 }).catch(() => null); result = { url: page.url() }; break;
        case "reload": await page.reload({ waitUntil: "domcontentloaded", timeout: 20000 }); result = { url: page.url(), title: await page.title() }; break;
        case "liveView": result = { url: await this.getLiveViewUrl() }; break;
        case "screenshot": {
          const bytes = await page.screenshot({ fullPage: false, type: "png" });
          return new Response(bytes, { headers: { "content-type": "image/png", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
        }
        default: return json({ error: "Unknown browser action." }, 400);
      }
      return json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Browser operation failed.";
      const normalized = message.toLowerCase();
      const rateLimited = /\\b429\\b/.test(normalized) || normalized.includes("rate limit") || normalized.includes("too many requests");
      return json(
        { error: message, retryable: rateLimited, retryAfterSeconds: rateLimited ? 20 : undefined },
        rateLimited ? 429 : 502,
      );
    } finally {
      const elapsed = Date.now() - started;
      await this.state.storage.put("usage", { day: today, usedMs: Math.min(DAILY_BROWSER_BUDGET_MS, used + elapsed), lastUsed: Date.now() });
      await this.state.storage.setAlarm(Date.now() + IDLE_TIMEOUT_MS);
    }
  }

  async alarm(): Promise<void> {
    const usage = await this.state.storage.get<{ day: string; usedMs: number; lastUsed: number }>("usage");
    if (usage && usage.day === new Date().toISOString().slice(0, 10)) {
      const idle = Math.min(Math.max(0, Date.now() - usage.lastUsed), IDLE_TIMEOUT_MS);
      await this.state.storage.put("usage", { ...usage, usedMs: Math.min(DAILY_BROWSER_BUDGET_MS, usage.usedMs + idle), lastUsed: Date.now() });
    }
    await this.closeCurrentBrowser();
  }
}

function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a), y = enc.encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
async function authorized(request: Request, env: Env): Promise<boolean> {
  const header = request.headers.get("authorization") ?? "";
  return header.startsWith("Bearer ") && Boolean(env.BROWSER_AGENT_TOKEN) && constantTimeEqual(header.slice(7), env.BROWSER_AGENT_TOKEN);
}
async function readJson(request: Request): Promise<Record<string, unknown>> {
  const raw = await readLimitedText(request, MAX_REQUEST_BODY);
  let data: unknown;
  try { data = JSON.parse(raw); } catch { throw new Error("Invalid JSON request."); }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("JSON object required.");
  return data as Record<string, unknown>;
}
function toolList() {
  return [
    { name: "browser_navigate", description: "Open a public HTTP or HTTPS webpage.", inputSchema: { type: "object", properties: { url: { type: "string", format: "uri" } }, required: ["url"], additionalProperties: false } },
    { name: "browser_get_text", description: "Read visible text from the current webpage.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
    { name: "browser_click", description: "Click the first element matching a Playwright selector.", inputSchema: { type: "object", properties: { selector: { type: "string", minLength: 1 } }, required: ["selector"], additionalProperties: false } },
    { name: "browser_type", description: "Fill an input matching a Playwright selector.", inputSchema: { type: "object", properties: { selector: { type: "string", minLength: 1 }, text: { type: "string" } }, required: ["selector", "text"], additionalProperties: false } },
    { name: "browser_scroll", description: "Scroll the current webpage vertically.", inputSchema: { type: "object", properties: { deltaY: { type: "integer", minimum: -5000, maximum: 5000, default: 700 } }, additionalProperties: false } },
    { name: "browser_tap", description: "Tap a coordinate in the 390x844 mobile browser viewport.", inputSchema: { type: "object", properties: { x: { type: "number", minimum: 0, maximum: 390 }, y: { type: "number", minimum: 0, maximum: 844 } }, required: ["x", "y"], additionalProperties: false } },
    { name: "browser_type_focused", description: "Insert text into the currently focused webpage element.", inputSchema: { type: "object", properties: { text: { type: "string", maxLength: 4000 } }, required: ["text"], additionalProperties: false } },
    { name: "browser_screenshot", description: "Capture a PNG screenshot of the current webpage.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
    { name: "browser_live_view", description: "Create a short-lived live URL to view and interact with the same shared browser session.", inputSchema: { type: "object", properties: {}, additionalProperties: false } }
  ];
}
async function callBrowser(env: Env, body: Record<string, unknown>): Promise<Response> {
  const id = env.BROWSER_SESSIONS.idFromName("private-owner");
  return env.BROWSER_SESSIONS.get(id).fetch(new Request("https://browser-session.internal/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
}
async function mcp(request: Request, env: Env): Promise<Response> {
  const payload = await readJson(request);
  if (payload.jsonrpc !== "2.0" || typeof payload.method !== "string") return json({ jsonrpc: "2.0", id: payload.id ?? null, error: { code: -32600, message: "Invalid JSON-RPC request." } }, 400);
  if (payload.method === "notifications/initialized") return new Response(null, { status: 202, headers: { "MCP-Protocol-Version": "2025-03-26" } });
  if (!("id" in payload)) return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request id is required." } }, 400);
  const id = payload.id;
  if (payload.method === "initialize") return new Response(JSON.stringify({ jsonrpc: "2.0", id, result: { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "personal-browser-agent", version: "0.1.0" } } }), { headers: { "content-type": "application/json; charset=utf-8", "MCP-Protocol-Version": "2025-03-26", "cache-control": "no-store" } });
  if (payload.method === "ping") return json({ jsonrpc: "2.0", id, result: {} });
  if (payload.method === "tools/list") return json({ jsonrpc: "2.0", id, result: { tools: toolList() } });
  if (payload.method === "tools/call") {
    const params = payload.params as { name?: string; arguments?: Record<string, unknown> } | undefined;
    const args = params?.arguments ?? {};
    const map: Record<string, Record<string, unknown>> = {
      browser_navigate: { action: "navigate", url: args.url as string },
      browser_get_text: { action: "text" },
      browser_click: { action: "click", selector: args.selector as string },
      browser_type: { action: "type", selector: args.selector as string, text: args.text as string },
      browser_scroll: { action: "scroll", deltaY: (args.deltaY as number | undefined) ?? 700 },
      browser_tap: { action: "tap", x: args.x as number, y: args.y as number },
      browser_type_focused: { action: "typeFocused", text: args.text as string },
      browser_screenshot: { action: "screenshot" },
      browser_live_view: { action: "liveView" }
    };
    const command = params?.name ? map[params.name] : undefined;
    if (!command) return json({ jsonrpc: "2.0", id, error: { code: -32602, message: "Unknown tool." } });
    const result = await callBrowser(env, command);
    if (!result.ok) {
      const detail = await result.text();
      return json({ jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: detail }] } });
    }
    if (params?.name === "browser_screenshot") {
      const bytes = new Uint8Array(await result.arrayBuffer());
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
      return json({ jsonrpc: "2.0", id, result: { content: [{ type: "image", data: btoa(binary), mimeType: "image/png" }] } });
    }
    const data = await result.json() as Record<string, unknown>;
    return json({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(data) }] } });
  }
  return json({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found." } });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/app")) return env.ASSETS.fetch(new Request(new URL("/index.html", url), { headers: request.headers }));
    if (request.method === "GET" && url.pathname === "/health") return json({ status: "ok", service: "personal-browser-agent-cloudflare" });
    if (!await authorized(request, env)) return json({ error: "A valid Bearer token is required." }, 401);
    if (url.pathname === "/session" && request.method === "GET") return json({ connected: true, service: "personal-browser-agent" });
    if (url.pathname === "/mcp" && request.method === "POST") {
      try { const response = await mcp(request, env); const headers = new Headers(response.headers); headers.set("MCP-Protocol-Version", "2025-03-26"); return new Response(response.body, { status: response.status, statusText: response.statusText, headers }); } catch (error) { const response = json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: error instanceof Error ? error.message : "Invalid request." } }, 400); const headers = new Headers(response.headers); headers.set("MCP-Protocol-Version", "2025-03-26"); return new Response(response.body, { status: response.status, headers }); }
    }
    const paths: Record<string, string> = { "/navigate": "navigate", "/text": "text", "/click": "click", "/type": "type", "/type-focused": "typeFocused", "/tap": "tap", "/back": "back", "/forward": "forward", "/reload": "reload", "/scroll": "scroll", "/screenshot": "screenshot", "/live-view": "liveView" };
    const action = paths[url.pathname];
    if (!action) {
      if (request.method === "GET") return env.ASSETS.fetch(request);
      return json({ error: "Route not found." }, 404);
    }
    try {
      let body: Record<string, unknown> = {};
      if (request.method === "POST") body = await readJson(request);
      else if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
      const command: Record<string, unknown> = { action };
      if (action === "navigate") command.url = body.url;
      if (action === "click") command.selector = body.selector;
      if (action === "type") { command.selector = body.selector; command.text = body.text; }
      if (action === "scroll") command.deltaY = body.deltaY ?? 700;
      if (action === "tap") { command.x = body.x; command.y = body.y; }
      if (action === "typeFocused") command.text = body.text;
      const response = await callBrowser(env, command);
      if (action === "screenshot" && response.ok) return response;
      return new Response(await response.text(), { status: response.status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
    } catch (error) { return json({ error: error instanceof Error ? error.message : "Request failed." }, 400); }
  }
};
