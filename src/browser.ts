import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { chromium, type Browser, type BrowserContext, type Page, type Route } from "playwright";

let browser: Browser | undefined;
let context: BrowserContext | undefined;
let page: Page | undefined;

function ipv4IsPublic(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b, c] = parts;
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

function ipv6ToBigInt(address: string): bigint | null {
  let input = address.toLowerCase();
  if (input.includes(".")) {
    const lastColon = input.lastIndexOf(":");
    const ipv4 = input.slice(lastColon + 1);
    if (!ipv4IsPublic(ipv4) && isIP(ipv4) !== 4) return null;
    const octets = ipv4.split(".").map(Number);
    input = input.slice(0, lastColon) + ":" + (((octets[0] << 8) | octets[1]).toString(16)) + ":" + (((octets[2] << 8) | octets[3]).toString(16));
  }
  const halves = input.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null;
  const groups = [...left, ...Array(missing).fill("0"), ...right];
  if (groups.length !== 8 || groups.some((part) => !/^[0-9a-f]{1,4}$/.test(part))) return null;
  return groups.reduce((value, part) => (value << 16n) | BigInt("0x" + part), 0n);
}

export function isPublicIpAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return ipv4IsPublic(address);
  if (version !== 6) return false;
  const value = ipv6ToBigInt(address);
  if (value === null) return false;
  // Only global-unicast 2000::/3 is eligible; exclude protocol, transition,
  // benchmarking, documentation, and other special-purpose allocations.
  if ((value >> 125n) !== 1n) return false;
  const first32 = value >> 96n;
  const first16 = value >> 112n;
  if ((first32 >= 0x20010000n && first32 <= 0x200101ffn) || first32 === 0x20010db8n) return false;
  if (first16 === 0x2002n || first16 === 0x3fffn) return false;
  // IPv4-mapped IPv6 must pass the IPv4 public-address policy.
  if ((value >> 32n) === 0xffffn) {
    const mapped = Number(value & 0xffffffffn);
    return ipv4IsPublic([(mapped >>> 24) & 255, (mapped >>> 16) & 255, (mapped >>> 8) & 255, mapped & 255].join("."));
  }
  return true;
}

export function validatePublicHttpUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("Invalid URL. Provide a complete http:// or https:// address.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Only HTTP and HTTPS pages are supported.");
  }
  if (url.username || url.password) {
    throw new Error("URLs containing embedded credentials are not allowed.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isIP(host) && !isPublicIpAddress(host)) {
    throw new Error("Local, private, and non-public IP addresses are not allowed.");
  }
  if (!isIP(host) && (host === "localhost" || host.endsWith(".localhost") || !host.includes("."))) {
    throw new Error("Local hostnames are not allowed.");
  }
  return url;
}

async function assertPublicDestination(url: URL): Promise<void> {
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const version = isIP(host);
  if (version) {
    if (!isPublicIpAddress(host)) throw new Error("A request to a non-public IP address was blocked.");
    return;
  }
  const records = await lookup(host, { all: true, verbatim: true });
  if (records.length === 0 || records.some((record) => !isPublicIpAddress(record.address))) {
    throw new Error("A hostname resolving to a local, private, or non-public IP address was blocked.");
  }
}

async function guardBrowserRequest(route: Route): Promise<void> {
  const requestUrl = route.request().url();
  let url: URL;
  try {
    url = validatePublicHttpUrl(requestUrl);
    await assertPublicDestination(url);
    await route.continue();
  } catch {
    await route.abort("blockedbyclient");
  }
}

async function currentPage(): Promise<Page> {
  if (!browser || !browser.isConnected()) {
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({ viewport: { width: 1365, height: 900 }, serviceWorkers: "block" });
    await context.route("**/*", guardBrowserRequest);
    page = await context.newPage();
  }
  if (!context || context.pages().every((tab) => tab.isClosed())) {
    context = await browser!.newContext({ viewport: { width: 1365, height: 900 } });
    await context.route("**/*", guardBrowserRequest);
    page = await context.newPage();
  }
  if (!page || page.isClosed()) page = await context!.newPage();
  return page;
}

export async function navigate(rawUrl: string): Promise<string> {
  const url = validatePublicHttpUrl(rawUrl);
  await assertPublicDestination(url);
  const tab = await currentPage();
  const response = await tab.goto(url.toString(), { waitUntil: "domcontentloaded", timeout: 30000 });
  return [`URL: ${tab.url()}`, `Title: ${await tab.title()}`, `HTTP status: ${response?.status() ?? "unknown"}`].join("\n");
}

export async function getText(): Promise<string> {
  const tab = await currentPage();
  return (await tab.locator("body").innerText({ timeout: 10000 })).slice(0, 30000);
}

export async function click(selector: string): Promise<string> {
  const tab = await currentPage();
  await tab.locator(selector).first().click({ timeout: 10000 });
  return `Clicked: ${selector}\nCurrent URL: ${tab.url()}`;
}

export async function typeText(selector: string, text: string): Promise<string> {
  const tab = await currentPage();
  await tab.locator(selector).first().fill(text, { timeout: 10000 });
  return `Entered text into: ${selector}`;
}

export async function scrollPage(deltaY: number): Promise<string> {
  const tab = await currentPage();
  await tab.mouse.wheel(0, deltaY);
  return `Scrolled by ${deltaY} pixels.`;
}

export async function screenshot(): Promise<Buffer> {
  const tab = await currentPage();
  return tab.screenshot({ fullPage: false, type: "png" });
}

export async function setTestContent(html: string): Promise<void> {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("setTestContent is available only in the test environment.");
  }
  const tab = await currentPage();
  await tab.setContent(html);
}

export async function closeBrowser(): Promise<void> {
  if (browser?.isConnected()) await browser.close();
  browser = undefined;
  context = undefined;
  page = undefined;
}
