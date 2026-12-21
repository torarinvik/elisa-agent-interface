// What the agent does, as the page shows it: the text it writes, the keys it
// holds down and where it points.

const KEPT_CHARACTERS = 40_000;
const KEPT_EVENTS = 6;

// The text the agent writes. Its bytes may split a character between two
// records, so they are decoded as one stream.
export class Written {
  #element;
  #decoder = new TextDecoder("utf-8", { fatal: false });

  constructor(element) {
    this.#element = element;
  }

  wrote(bytes) {
    const element = this.#element;
    const atEnd = element.scrollHeight - element.scrollTop - element.clientHeight < 8;
    const text = element.textContent + this.#decoder.decode(bytes, { stream: true });
    element.textContent = text.length > KEPT_CHARACTERS ? text.slice(-KEPT_CHARACTERS) : text;
    if (atEnd) element.scrollTop = element.scrollHeight;
  }

  clear() {
    this.#element.textContent = "";
  }
}

// The keys drawn, row by row: the key's usage number on the USB keyboard
// page, what is written on it, and how wide it is next to a letter key.
const LETTERS = (letters) => [...letters].map((letter) => [0x04 + letter.charCodeAt(0) - 97, letter.toUpperCase(), 1]);
const DIGITS = [..."1234567890"].map((digit, index) => [0x1e + index, digit, 1]);

const ROWS = [
  [[0x29, "esc", 1.2], [0x35, "`", 1], ...DIGITS, [0x2d, "-", 1], [0x2e, "=", 1], [0x2a, "⌫", 1.6]],
  [[0x2b, "tab", 1.6], ...LETTERS("qwertyuiop"), [0x2f, "[", 1], [0x30, "]", 1], [0x31, "\\", 1.2]],
  [[0x39, "caps", 1.9], ...LETTERS("asdfghjkl"), [0x33, ";", 1], [0x34, "'", 1], [0x28, "enter", 1.9]],
  [[0xe1, "shift", 2.4], ...LETTERS("zxcvbnm"), [0x36, ",", 1], [0x37, ".", 1], [0x38, "/", 1], [0xe5, "shift", 2.4]],
  [[0xe0, "ctrl", 1.4], [0xe2, "alt", 1.4], [0xe3, "meta", 1.4], [0x2c, "space", 5.6], [0xe6, "alt", 1.4], [0x50, "←", 1], [0x52, "↑", 1], [0x51, "↓", 1], [0x4f, "→", 1]],
];

const BUTTONS = [["left", 1], ["right", 2], ["middle", 4]];

// The agent's keyboard and pointer.
export class Hands {
  #keys = new Map();
  #names = new Map();
  #dot;
  #place;
  #buttons;
  #events;
  #frameWidth;
  #frameHeight;
  #heldBefore = "";

  constructor({ keyboard, dot, place, buttons, events }, frameWidth, frameHeight) {
    this.#dot = dot;
    this.#place = place;
    this.#buttons = buttons;
    this.#events = events;
    this.#frameWidth = frameWidth;
    this.#frameHeight = frameHeight;
    for (const row of ROWS) {
      const line = document.createElement("div");
      line.className = "row";
      for (const [usage, name, width] of row) {
        const key = document.createElement("span");
        key.className = "key";
        key.textContent = name;
        key.style.flexGrow = width;
        line.append(key);
        this.#keys.set(usage, key);
        this.#names.set(usage, name);
      }
      keyboard.append(line);
    }
  }

  keyed(usage, pressed) {
    this.#keys.get(usage)?.classList.toggle("down", pressed);
    const name = this.#names.get(usage) ?? `key 0x${usage.toString(16).padStart(2, "0")}`;
    this.#note(`${pressed ? "down" : "up  "}  ${name}`);
  }

  pointed(column, row, buttons, wheel) {
    const held = BUTTONS.filter(([, bit]) => buttons & bit).map(([name]) => name);
    this.#dot.hidden = false;
    this.#dot.style.left = `${((column + 0.5) / this.#frameWidth) * 100}%`;
    this.#dot.style.top = `${((row + 0.5) / this.#frameHeight) * 100}%`;
    this.#dot.classList.toggle("held", held.length > 0);
    this.#place.textContent = `column ${column}, row ${row}`;
    for (const [name, bit] of BUTTONS) this.#buttons[name].classList.toggle("held", Boolean(buttons & bit));
    if (held.join("+") !== this.#heldBefore) this.#note(held.length > 0 ? `hold  ${held.join(" + ")} button` : "let go of the buttons");
    if (wheel !== 0) this.#note(`wheel ${wheel > 0 ? "down" : "up"} ${Math.abs(wheel)}`);
    this.#heldBefore = held.join("+");
  }

  // Forget what an agent that has gone was holding.
  release() {
    for (const key of this.#keys.values()) key.classList.remove("down");
    for (const [name] of BUTTONS) this.#buttons[name].classList.remove("held");
    this.#dot.hidden = true;
    this.#dot.classList.remove("held");
    this.#place.textContent = "No pointer yet";
    this.#heldBefore = "";
  }

  #note(text) {
    const line = document.createElement("li");
    line.textContent = text;
    this.#events.prepend(line);
    while (this.#events.children.length > KEPT_EVENTS) this.#events.lastChild.remove();
  }
}
