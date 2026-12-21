import assert from "node:assert/strict";
import test from "node:test";
import { defaultAddress } from "../page/connection.mjs";

test("a local page addresses its own agent", () => {
  assert.equal(defaultAddress(new URL("http://localhost:8643/")), "ws://localhost:8643");
  assert.equal(defaultAddress(new URL("http://127.0.0.1:8642/")), "ws://127.0.0.1:8642");
  assert.equal(defaultAddress(new URL("https://[::1]:8443/")), "wss://[::1]:8443");
});

test("a separately hosted page retains the local default", () => {
  assert.equal(defaultAddress(new URL("https://localhost.example/")), "ws://localhost:8642");
  assert.equal(defaultAddress(new URL("file:///index.html")), "ws://localhost:8642");
});
