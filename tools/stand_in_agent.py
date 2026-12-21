#!/usr/bin/env python3
"""A stand-in for Elisa Agent, for trying the interface without the agent.

It serves the page and answers on the same port as an agent would: it takes
each step's frame, sound and typed text, writes back what was typed, presses
the keys of every line it is sent, and moves its pointer in a circle. Two
lines make it describe what it was given: `look` and `listen`.

    python3 tools/stand_in_agent.py

then open http://localhost:8642. docs/protocol.md describes the records.
It uses only the Python standard library.
"""
from __future__ import annotations

import argparse
import array
import asyncio
import base64
import hashlib
import math
import mimetypes
import struct
import sys
from dataclasses import dataclass, field
from pathlib import Path

HEADER = struct.Struct("<BBHII")
HELLO = struct.Struct("<HHHHIHBB")
KIND_HELLO, KIND_DATA, KIND_STEP_END = 1, 2, 3
CONTROL, VIDEO, AUDIO, CHARACTERS, TEXT, KEYBOARD, POINTER = range(7)
PROTOCOL_VERSION = 1

WEBSOCKET_KEY_SUFFIX = b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
OPCODE_CONTINUATION, OPCODE_TEXT, OPCODE_BINARY, OPCODE_CLOSE, OPCODE_PING, OPCODE_PONG = 0, 1, 2, 8, 9, 10
# A step's records are a little over 300 kB; nothing an interface sends is larger than this.
LARGEST_MESSAGE = 8_000_000

LEFT_SHIFT = 0xE1
# The key that types each character on a US keyboard: its usage number on
# the USB keyboard page, and whether shift is held.
PLAIN_KEYS = "abcdefghijklmnopqrstuvwxyz1234567890\n\x1b\b\t -=[]\\\x00;'`,./"
SHIFTED_KEYS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ!@#$%^&*()\x00\x00\x00\x00\x00_+{}|\x00:\"~<>?"
KEY_OF: dict[str, tuple[int, bool]] = {
    character: (0x04 + place, shifted)
    for keys, shifted in ((PLAIN_KEYS, False), (SHIFTED_KEYS, True))
    for place, character in enumerate(keys)
    if character != "\x00"
}


def record(kind: int, channel: int, step: int, payload: bytes = b"") -> bytes:
    """One record: its header and its payload."""
    return HEADER.pack(kind, channel, 0, step, len(payload)) + payload


@dataclass
class Formats:
    """What an interface's hello says it sends."""

    steps_per_second: int
    frame_width: int
    frame_height: int
    sample_rate: int
    samples_per_step: int
    bytes_per_pixel: int
    bytes_per_sample: int

    @property
    def frame_bytes(self) -> int:
        return self.frame_width * self.frame_height * self.bytes_per_pixel

    @property
    def sound_bytes(self) -> int:
        return self.samples_per_step * self.bytes_per_sample


@dataclass
class StandIn:
    """One interface's agent: what it was last given and what it has yet to do."""

    formats: Formats | None = None
    frame: bytes = b""
    sound: bytes = b""
    line: bytearray = field(default_factory=bytearray)
    writing: bytearray = field(default_factory=bytearray)
    key_events: list[tuple[int, bool]] = field(default_factory=list)
    click_steps: int = 0

    def receive(self, message: bytes) -> bytes:
        """Take the records of one message and return the records that answer them."""
        answer = bytearray()
        offset = 0
        while offset < len(message):
            if len(message) - offset < HEADER.size:
                raise ValueError("a header is cut short")
            kind, channel, _, step, payload_bytes = HEADER.unpack_from(message, offset)
            payload = message[offset + HEADER.size : offset + HEADER.size + payload_bytes]
            if len(payload) != payload_bytes:
                raise ValueError("a payload is cut short")
            offset += HEADER.size + payload_bytes
            if kind == KIND_HELLO:
                answer += self.greet(payload, step)
            elif kind == KIND_DATA:
                self.take(channel, payload)
            elif kind == KIND_STEP_END:
                answer += self.act(step)
            else:
                raise ValueError(f"record kind {kind} is unknown")
        return bytes(answer)

    def greet(self, payload: bytes, step: int) -> bytes:
        if len(payload) != HELLO.size:
            raise ValueError("the hello has the wrong size")
        version, *formats = HELLO.unpack(payload)
        if version != PROTOCOL_VERSION:
            raise ValueError(f"the interface speaks protocol {version}, this stand-in speaks {PROTOCOL_VERSION}")
        self.formats = Formats(*formats)
        self.writing += (
            f"Hello. I am a stand-in, not the agent. Each step I am given a frame of "
            f"{self.formats.frame_width} by {self.formats.frame_height} pixels and "
            f"{self.formats.samples_per_step} samples of sound.\n"
            "Type a line and I press its keys. `look` and `listen` make me say what I was given.\n"
        ).encode()
        return record(KIND_HELLO, CONTROL, step, b"the stand-in agent")

    def take(self, channel: int, payload: bytes) -> None:
        if self.formats is None:
            raise ValueError("data came before the hello")
        if channel == VIDEO:
            if len(payload) != self.formats.frame_bytes:
                raise ValueError(f"a frame has {len(payload)} bytes, not {self.formats.frame_bytes}")
            self.frame = payload
        elif channel == AUDIO:
            if len(payload) != self.formats.sound_bytes:
                raise ValueError(f"a block of sound has {len(payload)} bytes, not {self.formats.sound_bytes}")
            self.sound = payload
        elif channel == CHARACTERS:
            self.line += payload
            while b"\n" in self.line:
                line, _, rest = bytes(self.line).partition(b"\n")
                self.line = bytearray(rest)
                self.answer(line.decode("utf-8", errors="replace"))
        else:
            raise ValueError(f"an interface does not send channel {channel}")

    def answer(self, line: str) -> None:
        """Queue what the stand-in writes and presses for one typed line."""
        if line.strip() == "look":
            self.writing += f"{self.seen()}\n".encode()
        elif line.strip() == "listen":
            self.writing += f"{self.heard()}\n".encode()
        else:
            self.writing += f"You typed: {line}\n".encode()
        for character in line + "\n":
            usage, shifted = KEY_OF.get(character, (0, False))
            if usage == 0:
                continue
            presses = [(LEFT_SHIFT, True), (usage, True), (usage, False), (LEFT_SHIFT, False)]
            self.key_events += presses if shifted else presses[1:3]
        self.click_steps = 6

    def seen(self) -> str:
        colours = [sum(self.frame[first::4]) / max(1, len(self.frame) // 4) for first in range(3)]
        brightness = sum(colours) / 3
        strongest = max(range(3), key=colours.__getitem__)
        if brightness < 4:
            return "I see black."
        if max(colours) - min(colours) < 8:
            return f"I see a picture with no leaning to any colour, brightness {brightness:.0f} of 255."
        return f"I see a picture that leans {('red', 'green', 'blue')[strongest]}, brightness {brightness:.0f} of 255."

    def heard(self) -> str:
        samples = array.array("h", self.sound)
        if sys.byteorder == "big":
            samples.byteswap()
        loudest = max((abs(sample) for sample in samples), default=0)
        if loudest < 64:
            return "I hear silence."
        crossings = sum(1 for before, after in zip(samples, samples[1:]) if before < 0 <= after)
        pitch = crossings * self.formats.steps_per_second if self.formats else 0
        return f"I hear sound, loudest sample {loudest} of 32767, rising through zero about {pitch} times a second."

    def act(self, step: int) -> bytes:
        """What the stand-in does in answer to one step."""
        if self.formats is None:
            raise ValueError("a step ended before the hello")
        answer = bytearray()
        if self.writing:
            answer += record(KIND_DATA, TEXT, step, bytes(self.writing))
            self.writing.clear()
        if self.key_events:
            usage, pressed = self.key_events.pop(0)
            answer += record(KIND_DATA, KEYBOARD, step, struct.pack("<HBB", usage, pressed, 0))
        turn = step / (self.formats.steps_per_second * 6) * math.tau
        column = round((0.5 + 0.35 * math.cos(turn)) * (self.formats.frame_width - 1))
        row = round((0.5 + 0.35 * math.sin(turn)) * (self.formats.frame_height - 1))
        buttons = 1 if self.click_steps > 0 else 0
        self.click_steps = max(0, self.click_steps - 1)
        answer += record(KIND_DATA, POINTER, step, struct.pack("<HHBBh", column, row, buttons, 0, 0))
        answer += record(KIND_STEP_END, CONTROL, step)
        return bytes(answer)


def unmasked(payload: bytes, mask: bytes) -> bytes:
    """The payload of a frame from a browser, which arrives XORed with a four-byte mask."""
    repeated = mask * (len(payload) // 4 + 1)
    number = int.from_bytes(payload, "big") ^ int.from_bytes(repeated[: len(payload)], "big")
    return number.to_bytes(len(payload), "big")


async def read_message(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> bytes | None:
    """The next binary message, or None once the browser closes the connection."""
    parts = bytearray()
    while True:
        first, second = await reader.readexactly(2)
        opcode, length = first & 0x0F, second & 0x7F
        if length == 126:
            (length,) = struct.unpack(">H", await reader.readexactly(2))
        elif length == 127:
            (length,) = struct.unpack(">Q", await reader.readexactly(8))
        if not second & 0x80 or length + len(parts) > LARGEST_MESSAGE:
            return None
        mask = await reader.readexactly(4)
        payload = unmasked(await reader.readexactly(length), mask)
        if opcode == OPCODE_CLOSE:
            return None
        if opcode == OPCODE_PING:
            writer.write(frame(OPCODE_PONG, payload))
        elif opcode in (OPCODE_BINARY, OPCODE_CONTINUATION):
            parts += payload
            if first & 0x80:
                return bytes(parts)
        elif opcode == OPCODE_TEXT:
            return None


def frame(opcode: int, payload: bytes) -> bytes:
    """One whole WebSocket frame from a server, which is not masked."""
    if len(payload) < 126:
        return bytes((0x80 | opcode, len(payload))) + payload
    if len(payload) < 65536:
        return bytes((0x80 | opcode, 126)) + struct.pack(">H", len(payload)) + payload
    return bytes((0x80 | opcode, 127)) + struct.pack(">Q", len(payload)) + payload


async def converse(reader: asyncio.StreamReader, writer: asyncio.StreamWriter, key: str) -> None:
    """Answer one interface until it leaves."""
    accept = base64.b64encode(hashlib.sha1(key.encode() + WEBSOCKET_KEY_SUFFIX).digest()).decode()
    writer.write(
        f"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n".encode()
    )
    stand_in = StandIn()
    print("an interface connected", flush=True)
    try:
        while (message := await read_message(reader, writer)) is not None:
            answer = stand_in.receive(message)
            if answer:
                writer.write(frame(OPCODE_BINARY, answer))
                await writer.drain()
    except ValueError as fault:
        print(f"the interface sent something that is not the protocol: {fault}", flush=True)
    except asyncio.IncompleteReadError:
        pass
    print("the interface left", flush=True)


def page_file(root: Path, target: str) -> Path | None:
    """The file under `root` that a request for `target` names, if there is one."""
    path = target.split("?", 1)[0].split("#", 1)[0].lstrip("/") or "index.html"
    found = (root / path).resolve()
    return found if found.is_file() and found.is_relative_to(root) else None


async def serve(reader: asyncio.StreamReader, writer: asyncio.StreamWriter, root: Path) -> None:
    """Answer one connection: the agent's side of a WebSocket, or one file of the page."""
    try:
        head = (await reader.readuntil(b"\r\n\r\n")).decode("latin-1").split("\r\n")
        target = head[0].split(" ")[1]
        headers = {name.strip().lower(): value.strip() for name, _, value in (line.partition(":") for line in head[1:])}
        if headers.get("upgrade", "").lower() == "websocket" and "sec-websocket-key" in headers:
            await converse(reader, writer, headers["sec-websocket-key"])
        elif (found := page_file(root, target)) is not None:
            body = found.read_bytes()
            kind = "application/wasm" if found.suffix == ".wasm" else "text/javascript" if found.suffix in (".mjs", ".js") else mimetypes.guess_type(found.name)[0] or "application/octet-stream"
            writer.write(f"HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {len(body)}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n".encode() + body)
        else:
            writer.write(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
        await writer.drain()
    except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, ConnectionError, IndexError):
        pass
    finally:
        writer.close()


async def run(port: int, root: Path) -> None:
    async def connected(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        await serve(reader, writer, root)

    server = await asyncio.start_server(connected, "127.0.0.1", port)
    if not (root / ".elisapkg" / "build" / "elisa-agent-interface.wasm").is_file():
        print("the module is not built yet: run `elisapkg build` in this package first", flush=True)
    print(f"open http://localhost:{port}  (Ctrl-C stops the stand-in)", flush=True)
    async with server:
        await server.serve_forever()


def main() -> None:
    parser = argparse.ArgumentParser(description="Serve the interface and stand in for Elisa Agent.")
    parser.add_argument("--port", type=int, default=8642, help="the port to serve on (default: 8642)")
    arguments = parser.parse_args()
    try:
        asyncio.run(run(arguments.port, Path(__file__).resolve().parent.parent))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
