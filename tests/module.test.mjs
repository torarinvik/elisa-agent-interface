// Checks of the WebAssembly module on its own, with no page and no agent.
// Build it first with `elisapkg build`, then run `node --test tests/`.
import assert from "node:assert/strict";
import { test } from "node:test";

import load from "../.elisapkg/build/elisa-agent-interface.mjs";

const HEADER_BYTES = 12;
const KIND = { hello: 1, data: 2, stepEnd: 3 };
const CHANNEL = { control: 0, video: 1, audio: 2, characters: 3, text: 4, keyboard: 5, pointer: 6 };

// A module whose calls to the page are kept in `shown`, in order.
async function loaded() {
  const shown = [];
  let module;
  const text = (pointer, count) => new TextDecoder().decode(new Uint8Array(module.memory.buffer, pointer, count));
  module = await load(undefined, {
    env: {
      page_agent_named: (pointer, count) => shown.push(["named", text(pointer, count)]),
      page_agent_wrote: (pointer, count) => shown.push(["wrote", text(pointer, count)]),
      page_agent_keyed: (usage, pressed) => shown.push(["keyed", usage, pressed]),
      page_agent_pointed: (column, row, buttons, wheel) => shown.push(["pointed", column, row, buttons, wheel]),
    },
  });
  return { module, shown };
}

// The records in the first `count` bytes at `pointer`.
function records(module, pointer, count) {
  const view = new DataView(module.memory.buffer, pointer, count);
  const found = [];
  for (let offset = 0; offset < count; ) {
    const payloadBytes = view.getUint32(offset + 8, true);
    found.push({
      kind: view.getUint8(offset),
      channel: view.getUint8(offset + 1),
      step: view.getUint32(offset + 4, true),
      payload: new Uint8Array(module.memory.buffer, pointer + offset + HEADER_BYTES, payloadBytes),
    });
    offset += HEADER_BYTES + payloadBytes;
  }
  return found;
}

function record(kind, channel, payload) {
  const bytes = new Uint8Array(HEADER_BYTES + payload.length);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, kind);
  view.setUint8(1, channel);
  view.setUint32(8, payload.length, true);
  bytes.set(payload, HEADER_BYTES);
  return bytes;
}

function receive(module, ...parts) {
  const bytes = Uint8Array.from(parts.flatMap((part) => [...part]));
  new Uint8Array(module.memory.buffer, module.inbound_pointer(), bytes.length).set(bytes);
  return module.receive(bytes.length);
}

function type(module, text) {
  const bytes = new TextEncoder().encode(text);
  new Uint8Array(module.memory.buffer, module.characters_pointer(), bytes.length).set(bytes);
  return module.typed_more(bytes.length);
}

test("a step is a frame, a block of sound and its end", async () => {
  const { module } = await loaded();
  const frameBytes = module.frame_width() * module.frame_height() * 4;
  const sent = records(module, module.outbound_pointer(), module.step());
  assert.deepEqual(sent.map((one) => [one.kind, one.channel, one.step, one.payload.length]), [
    [KIND.data, CHANNEL.video, 0, frameBytes],
    [KIND.data, CHANNEL.audio, 0, module.samples_per_step() * 2],
    [KIND.stepEnd, CHANNEL.control, 0, 0],
  ]);
  assert.equal(sent[0].payload.byteOffset, module.frame_pointer());
  assert.equal(module.next_step(), 1);
  assert.equal(records(module, module.outbound_pointer(), module.step())[2].step, 1);
});

test("typed bytes travel with the next step only", async () => {
  const { module } = await loaded();
  assert.ok(type(module, "hei "));
  assert.ok(type(module, "på deg\n"));
  const sent = records(module, module.outbound_pointer(), module.step());
  assert.deepEqual(sent.map((one) => one.channel), [CHANNEL.video, CHANNEL.audio, CHANNEL.characters, CHANNEL.control]);
  assert.equal(new TextDecoder().decode(sent[2].payload), "hei på deg\n");
  assert.equal(records(module, module.outbound_pointer(), module.step()).length, 3);
  assert.equal(module.typed_more(module.characters_room() + 1), false);
});

test("the sources choose what a step carries", async () => {
  const { module } = await loaded();
  const frame = () => new Uint8Array(module.memory.buffer, module.frame_pointer(), module.frame_width() * module.frame_height() * 4);
  const sound = () => new Int16Array(records(module, module.outbound_pointer(), module.step())[1].payload.slice().buffer);

  assert.ok(Math.max(...sound()) > 16000, "the tone is the first sound");
  assert.equal(module.sound_peak(), 16383);
  assert.ok(frame().some((byte, index) => index % 4 !== 3 && byte !== 0), "the test picture is the first frame");

  assert.ok(module.choose_video(0) && module.choose_audio(0));
  assert.ok(sound().every((sample) => sample === 0));
  assert.equal(module.sound_peak(), 0);
  assert.ok(frame().every((byte, index) => byte === (index % 4 === 3 ? 255 : 0)));

  assert.ok(module.choose_video(1) && module.choose_audio(1));
  frame().fill(7);
  new Float32Array(module.memory.buffer, module.microphone_pointer(), module.samples_per_step()).set([0.5, -0.25, 2, -2]);
  assert.deepEqual([...sound().slice(0, 5)], [16383, -8191, 32767, -32767, 0]);
  assert.ok(frame().every((byte) => byte === 7), "the page's picture is left as it is");

  assert.equal(module.choose_video(3), false);
  assert.equal(module.choose_audio(9), false);
});

test("the oscilloscope shows a trace and lets it fade", async () => {
  const { module } = await loaded();
  const lit = () => {
    const picture = new Uint8Array(module.memory.buffer, module.scope_pointer(), module.scope_width() * module.scope_height() * 4);
    let count = 0;
    for (let pixel = 0; pixel < picture.length; pixel += 4) if (picture[pixel + 1] > 200) count += 1;
    return count;
  };
  module.step();
  assert.ok(lit() >= module.scope_width(), "every column holds part of the trace");
  module.choose_audio(0);
  module.step();
  const flat = lit();
  assert.equal(flat, module.scope_width(), "silence is one flat line");
  for (let step = 0; step < 40; step += 1) module.step();
  assert.equal(lit(), flat, "the faded tone has left only the flat line");
});

test("the hello states the formats", async () => {
  const { module } = await loaded();
  const [hello] = records(module, module.hello_pointer(), module.hello());
  const view = new DataView(hello.payload.buffer, hello.payload.byteOffset, hello.payload.length);
  assert.deepEqual([hello.kind, hello.channel, hello.payload.length], [KIND.hello, CHANNEL.control, 16]);
  assert.deepEqual(
    [view.getUint16(0, true), view.getUint16(2, true), view.getUint16(4, true), view.getUint16(6, true), view.getUint32(8, true), view.getUint16(12, true), view.getUint8(14), view.getUint8(15)],
    [1, module.steps_per_second(), module.frame_width(), module.frame_height(), module.sample_rate(), module.samples_per_step(), 4, 2],
  );
});

test("what the agent sends is shown in order", async () => {
  const { module, shown } = await loaded();
  const status = receive(
    module,
    record(KIND.hello, CHANNEL.control, new TextEncoder().encode("stand-in")),
    record(KIND.data, CHANNEL.text, new TextEncoder().encode("hei på deg")),
    record(KIND.data, CHANNEL.keyboard, [0x0b, 0, 1, 0, 0x0b, 0, 0, 0]),
    record(KIND.data, CHANNEL.pointer, [0x3f, 0x01, 0xef, 0x00, 5, 0, 0xff, 0xff]),
    record(KIND.stepEnd, CHANNEL.control, []),
  );
  assert.equal(status, 0);
  assert.deepEqual(shown, [
    ["named", "stand-in"],
    ["wrote", "hei på deg"],
    ["keyed", 0x0b, 1],
    ["keyed", 0x0b, 0],
    ["pointed", 319, 239, 5, -1],
  ]);
});

test("bytes that are not records are refused by number", async () => {
  const { module, shown } = await loaded();
  const text = record(KIND.data, CHANNEL.text, [104, 105]);
  assert.equal(module.receive(module.inbound_room() + 1), 1, "more than the buffer holds");
  assert.equal(receive(module, text.slice(0, 13)), 2, "a payload cut short");
  assert.equal(receive(module, text.slice(0, 5)), 2, "a header cut short");
  assert.equal(receive(module, record(9, CHANNEL.text, [])), 3, "an unknown kind");
  assert.equal(receive(module, record(KIND.data, 77, [])), 4, "an unknown channel");
  assert.equal(receive(module, record(KIND.data, CHANNEL.video, [])), 4, "a channel an interface does not receive");
  assert.equal(receive(module, record(KIND.data, CHANNEL.keyboard, [1, 2, 3])), 5, "half a key event");
  assert.equal(receive(module, record(KIND.data, CHANNEL.pointer, [1, 2, 3, 4])), 5, "half a pointer event");
  assert.deepEqual(shown, []);
  assert.equal(receive(module, text, record(9, CHANNEL.text, [])), 3);
  assert.deepEqual(shown, [["wrote", "hi"]], "records before a fault are shown");
});
