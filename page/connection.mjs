// The WebSocket to an agent. While it is wanted and closed, it is tried
// again every two seconds, so the page and the agent can start in either order.

const RETRY_MILLISECONDS = 2000;
// With this many bytes still unsent, the agent is not keeping up.
const BEHIND_BYTES = 4_000_000;

export class Connection {
  #socket = null;
  #address = "";
  #wanted = false;
  #retry = 0;
  #handlers;

  // `handlers.opened()`, `handlers.closed()` and `handlers.received(bytes)`
  // are called as the connection changes and as bytes arrive.
  constructor(handlers) {
    this.#handlers = handlers;
  }

  get wanted() { return this.#wanted; }
  get open() { return this.#socket?.readyState === WebSocket.OPEN; }
  get behind() { return this.open && this.#socket.bufferedAmount > BEHIND_BYTES; }

  seek(address) {
    this.leave();
    this.#address = address;
    this.#wanted = true;
    this.#try();
  }

  leave() {
    this.#wanted = false;
    clearTimeout(this.#retry);
    this.#socket?.close();
    this.#socket = null;
  }

  // Send a copy of `bytes` as one message.
  send(bytes) {
    if (this.open) this.#socket.send(bytes);
  }

  #try() {
    let socket;
    try {
      socket = new WebSocket(this.#address);
    } catch {
      this.#wanted = false;
      this.#handlers.closed("That is not an address a browser can connect to.");
      return;
    }
    socket.binaryType = "arraybuffer";
    socket.onopen = () => this.#handlers.opened();
    socket.onmessage = (message) => {
      if (message.data instanceof ArrayBuffer) this.#handlers.received(new Uint8Array(message.data));
    };
    socket.onclose = () => {
      if (this.#socket !== socket) return;
      this.#socket = null;
      this.#handlers.closed("");
      if (this.#wanted) this.#retry = setTimeout(() => this.#try(), RETRY_MILLISECONDS);
    };
    this.#socket = socket;
  }
}
