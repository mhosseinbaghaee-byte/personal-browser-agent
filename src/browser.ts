import { chromium, type Browser, type Page } from "playwright";

let browser: Browser | undefined;
let page: Page | undefined;

async function currentPage(): Promise<Page> {
  if (!browser || !browser.isConnected()) {
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
  }
  if (!page || page.isClosed()) page = await browser.newPage();
  return page;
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
  const host = url.hostname.toLowerCase();
  if (
    host === "localhost" || host === "::1" || host === "0.0.0.0" ||
    host.endsWith(".localhost") || /^127\./.test(host) ||
    /^10\./.test(host) || /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error("Local and private-network addresses are not allowed.");
  }
  return url;
}

export async function navigate(rawUrl: string): Promise<string> {
  const url = validatePublicHttpUrl(rawUrl);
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

export async function closeBrowser(): Promise<void> {
  if (browser?.isConnected()) await browser.close();
  browser = undefined;
  page = undefined;
}