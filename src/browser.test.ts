import test from "node:test";
import assert from "node:assert/strict";
import { validatePublicHttpUrl } from "./browser.js";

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

test("rejects common local and private IPv4 destinations", () => {
  for (const address of [
    "http://localhost",
    "http://127.0.0.1",
    "http://10.0.0.1",
    "http://172.16.0.1",
    "http://192.168.1.1",
    "http://169.254.1.1"
  ]) {
    assert.throws(() => validatePublicHttpUrl(address), /Local and private-network/);
  }
});
