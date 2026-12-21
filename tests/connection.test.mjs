import assert from "node:assert/strict";
import test from "node:test";
import { Connection, defaultAddress } from "../page/connection.mjs";

test("a local page addresses its own agent", () => {
  assert.equal(defaultAddress(new URL("http://localhost:8643/")), "ws://localhost:8643");
  assert.equal(defaultAddress(new URL("http://127.0.0.1:8642/")), "ws://127.0.0.1:8642");
  assert.equal(defaultAddress(new URL("https://[::1]:8443/")), "wss://[::1]:8443");
});

test("a separately hosted page retains the local default", () => {
  assert.equal(defaultAddress(new URL("https://localhost.example/")), "ws://localhost:8642");
  assert.equal(defaultAddress(new URL("file:///index.html")), "ws://localhost:8642");
});

test("navigation releases the host and restores only a wanted connection", (t) => {
  const sockets = [];
  const previous = globalThis.WebSocket;
  t.after(() => { globalThis.WebSocket = previous; });
  globalThis.WebSocket = class {
    constructor(address) { this.address = address; sockets.push(this); }
    close() { this.closed = true; }
  };
  const page = new EventTarget();
  const connection = new Connection({});
  const restored = Object.assign(new Event("pageshow"), { persisted: true });
  connection.followNavigation(page, () => {});
  connection.seek("ws://localhost:8652");
  page.dispatchEvent(new Event("beforeunload"));
  assert.equal(sockets[0].closed, true);
  assert.equal(connection.wanted, false);
  page.dispatchEvent(restored);
  assert.equal(sockets[1].address, sockets[0].address);
  connection.leave();
  page.dispatchEvent(new Event("beforeunload"));
  page.dispatchEvent(restored);
  assert.equal(sockets.length, 2);
});
