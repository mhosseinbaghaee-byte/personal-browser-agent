import test from "node:test";
import assert from "node:assert/strict";
import {
  click,
  closeBrowser,
  getText,
  isPublicIpAddress,
  screenshot,
  scrollPage,
  setTestContent,
  typeText,
  validatePublicHttpUrl
} from "./browser.js";

process.env.NODE_ENV = "test";

test("accepts public HTTP and HTTPS URLs", () => {
  assert.equal(validatePublicHttpUrl("https://example.com/path").hostname, "example.com");
  assert.equal(validatePublicHttpUrl("http://example.org").protocol, "http:");
});

test("rejects non-HTTP protocols", () => {
  assert.throws(() => validatePublicHttpUrl("file:///etc/passwd"), /Only HTTP and HTTPS/);
  assert.throws(() => validatePublicHttpUrl("javascript:alert(1)"), /Only HTTP and HTTPS/);
});

test("rejects embedded URL credentials", () => {
  assert.throws(() => validatePublicHttpUrl("https://user:pass@example.com"), /embedded credentials/);
});

test("rejects local, private, shared, reserved and documentation IPv4 ranges", () => {
  for (const address of [
    "0.0.0.0", "10.0.0.1", "100.64.0.1", "127.0.0.1", "169.254.1.1",
    "172.16.0.1", "192.0.0.1", "192.0.2.1", "192.168.1.1",
    "198.18.0.1", "198.51.100.1", "203.0.113.1", "224.0.0.1", "240.0.0.1"
  ]) {
    assert.equal(isPublicIpAddress(address), false, address);
    assert.throws(() => validatePublicHttpUrl(`http://${address}`), /non-public IP/);
  }
});

test("accepts globally routable IPv4 addresses", () => {
  for (const address of ["1.1.1.1", "8.8.8.8", "93.184.216.34"]) {
    assert.equal(isPublicIpAddress(address), true, address);
  }
});

test("rejects IPv6 loopback, unique-local, link-local and documentation ranges", () => {
  for (const address of ["::1", "fc00::1", "fd12:3456::1", "fe80::1", "2001:db8::1", "2002::1"]) {
    assert.equal(isPublicIpAddress(address), false, address);
    assert.throws(() => validatePublicHttpUrl(`http://[${address}]`), /non-public IP/);
  }
});

test("accepts global-unicast IPv6 addresses", () => {
  assert.equal(isPublicIpAddress("2606:4700:4700::1111"), true);
});

test("executes click, text entry, scrolling, text extraction and screenshot on a controlled page", async () => {
  try {
    await setTestContent(`<!doctype html>
      <html><body style="min-height:2400px">
        <button id="action">Run</button>
        <input id="name" />
        <p id="result">Ready</p>
        <script>
          document.querySelector("#action").addEventListener("click", () => {
            document.querySelector("#result").textContent = "Clicked successfully";
          });
        </script>
      </body></html>`);
    assert.match(await click("#action"), /Clicked: #action/);
    await typeText("#name", "Browser test");
    assert.match(await getText(), /Clicked successfully/);
    assert.match(await scrollPage(700), /Scrolled by 700 pixels/);
    const image = await screenshot();
    assert.ok(image.length > 1000);
  } finally {
    await closeBrowser();
  }
});
