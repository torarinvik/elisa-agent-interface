# Elisa Agent interface

A web page for trying Elisa Agent by hand. It shows what the agent is given
and what the agent does with it:

| To the agent | From the agent |
| --- | --- |
| **Video**: the frame the agent is sent, from a camera, a shared screen, a test picture, or nothing (black) | **Text**: what the agent writes |
| **Audio**: an oscilloscope of the sound the agent is sent, from a microphone, a test tone, or nothing (silence) | **Keyboard and pointer**: the keys the agent holds down and where it points |
| **Text**: a line you type, sent when you press Enter | |

The page holds none of the agent. It is written in Elisa and compiled to
WebAssembly, with a thin layer of JavaScript for what only a browser can do:
the camera, the screen, the microphone, the canvases and the connection.

## Run it

You need [elisapkg](https://github.com/torarinvik/elisa-pkg) with a `wasm-ld`
linker (`elisapkg doctor` says whether one is found) and Python 3.9 or later.

```sh
elisapkg build
python3 tools/stand_in_agent.py
```

Then open <http://localhost:8642>. The second command serves the page and
stands in for the agent: it writes back what you type, presses the keys of
each line, moves a pointer in a circle, and answers `look` and `listen` with
a description of the frame and the sound it was last given. It is there for
trying the page; it is not the agent.

Browsers offer the camera, the screen and the microphone only to pages opened
from `localhost` or over HTTPS, and ask your leave the first time.

## Connect an agent

The page connects to the WebSocket address in its top bar. On localhost
or a loopback IP it defaults to the page's host and port, so separate local
agents can serve separate tabs. Elsewhere it defaults to `ws://localhost:8642`.
An address you save takes precedence. The page retries every two seconds. Anything that speaks the records in [docs/protocol.md](docs/protocol.md)
can be the agent. The page sends one frame and one block of sound 20 times a
second, in the formats its hello states.

## How it is laid out

| Path | Holds |
| --- | --- |
| `src/format.elisa` | the frame, sound and step sizes |
| `src/wire.elisa` | the records and their bytes |
| `src/pattern.elisa`, `src/tone.elisa` | the test picture and the test tone |
| `src/sound.elisa`, `src/scope.elisa` | blocks of sound and the oscilloscope picture |
| `src/outputs.elisa` | reading what the agent sends |
| `src/session.elisa` | the buffers shared with the page, and the step that fills them |
| `src/web.elisa` | what the page may call |
| `index.html`, `page/` | the page |
| `tools/stand_in_agent.py` | the stand-in agent and page server |
| `tests/` | checks of the module on its own |

A step's records lie end to end in one buffer of the module's memory. The page
writes a camera picture straight into the record that carries it, the module
fills in the rest, and the page sends the bytes as they stand.

## Test it

```sh
elisapkg build
node --test tests/
```
