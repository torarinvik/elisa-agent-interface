// The page: it fills the module's buffers from this computer's camera, screen
// and microphone, runs a step at the agent's pace, shows the frame and the
// oscilloscope picture the module made, and carries the step's records to the
// agent. src/ holds the module; docs/protocol.md describes the records.
import { Connection, defaultAddress } from "./connection.mjs";
import { Hands, Written } from "./outputs.mjs";
import { Microphone, Picture } from "./sources.mjs";

const MODULE = "../.elisapkg/build/elisa-agent-interface.mjs";
const KEPT_LINES = 30;
// The numbers `choose_video` and `choose_audio` take, as src/format.elisa orders them.
const VIDEO = { black: 0, camera: 1, screen: 1, pattern: 2 };
const AUDIO = { silence: 0, microphone: 1, tone: 2 };
const FAULTS = ["", "more bytes than fit", "a record cut short", "a kind of record it does not know", "a channel it does not receive", "a payload of the wrong size"];

const find = (id) => document.getElementById(id);

function notify(text) {
  find("notice").textContent = text;
  find("notice").hidden = text === "";
}

async function start() {
  const written = new Written(find("written"));
  let elisa;
  let hands;
  const bytesAt = (pointer, count) => new Uint8Array(elisa.memory.buffer, pointer, count);
  const { default: load } = await import(MODULE);
  elisa = await load(new URL(MODULE.replace(".mjs", ".wasm"), import.meta.url), {
    env: {
      page_agent_named: (pointer, count) => showAgent(new TextDecoder().decode(bytesAt(pointer, count))),
      page_agent_wrote: (pointer, count) => written.wrote(bytesAt(pointer, count)),
      page_agent_keyed: (usage, pressed) => hands.keyed(usage, Boolean(pressed)),
      page_agent_pointed: (column, row, buttons, wheel) => hands.pointed(column, row, buttons, wheel),
    },
  });

  const frameWidth = elisa.frame_width();
  const frameHeight = elisa.frame_height();
  const frameBytes = frameWidth * frameHeight * 4;
  const scopeWidth = elisa.scope_width();
  const scopeHeight = elisa.scope_height();
  const samplesPerStep = elisa.samples_per_step();
  const stepsPerSecond = elisa.steps_per_second();

  hands = new Hands(
    { keyboard: find("keyboard"), dot: find("dot"), place: find("place"), events: find("events"), buttons: { left: find("button-left"), middle: find("button-middle"), right: find("button-right") } },
    frameWidth,
    frameHeight,
  );
  find("pad").style.aspectRatio = `${frameWidth} / ${frameHeight}`;
  find("frame").style.aspectRatio = `${frameWidth} / ${frameHeight}`;
  find("video-facts").textContent = `${frameWidth} × ${frameHeight} pixels · RGBA · ${stepsPerSecond} frames a second`;
  find("audio-facts").textContent = `${elisa.sample_rate()} Hz · 16-bit mono · ${samplesPerStep} samples a step`;

  const frameCanvas = find("frame");
  const scopeCanvas = find("scope");
  frameCanvas.width = frameWidth;
  frameCanvas.height = frameHeight;
  scopeCanvas.width = scopeWidth;
  scopeCanvas.height = scopeHeight;
  const frameContext = frameCanvas.getContext("2d");
  const scopeContext = scopeCanvas.getContext("2d");
  // Draw the picture that lies in the module's memory at `pointer`.
  const draw = (context, pointer, width, height) =>
    context.putImageData(new ImageData(new Uint8ClampedArray(elisa.memory.buffer, pointer, width * height * 4), width, height), 0, 0);

  // The connection to the agent.
  let agentName = "";
  const connection = new Connection({
    opened() {
      agentName = "";
      notify("");
      connection.send(bytesAt(elisa.hello_pointer(), elisa.hello()));
      showLink();
    },
    closed(reason) {
      hands.release();
      showLink(reason);
    },
    received(bytes) {
      const fault = bytes.length > elisa.inbound_room() ? 1 : (bytesAt(elisa.inbound_pointer(), bytes.length).set(bytes), elisa.receive(bytes.length));
      if (fault !== 0) notify(`The agent sent ${FAULTS[fault] ?? "something this page cannot read"}. What came before it in the same message is shown.`);
    },
  });

  connection.followNavigation(window, () => {
    hands.release();
    showLink();
  });

  function showAgent(name) {
    agentName = name;
    showLink();
  }

  function showLink(reason = "") {
    const state = connection.open ? "on" : connection.wanted ? "seeking" : "off";
    find("lamp").dataset.state = state;
    find("connect").textContent = connection.wanted ? "Disconnect" : "Connect";
    find("status").textContent = reason || {
      on: agentName ? `Connected to ${agentName}` : "Connected",
      seeking: "Looking for an agent…",
      off: "Not connected",
    }[state];
  }

  find("address").value = localStorage.getItem("agent-address") ?? defaultAddress(location);
  find("link").addEventListener("submit", (event) => {
    event.preventDefault();
    if (connection.wanted) connection.leave();
    else {
      localStorage.setItem("agent-address", find("address").value.trim());
      connection.seek(find("address").value.trim());
    }
    showLink();
  });

  // The sources of video and sound.
  const picture = new Picture(frameWidth, frameHeight);
  const microphone = new Microphone();
  let pictureRuns = false;
  let microphoneRuns = false;

  // Switch to the source `select` names. A source that cannot be used, or
  // that the person declines, leaves the one `before` it running.
  async function chooseVideo(select, before) {
    const wanted = select.value;
    try {
      if (wanted === "camera" || wanted === "screen") {
        await picture.start(wanted, () => {
          select.value = "black";
          chooseVideo(select, wanted);
        });
      } else picture.stop();
    } catch (failure) {
      notify(`The ${wanted} could not be used: ${failure.message}`);
      select.value = before;
      return before;
    }
    pictureRuns = wanted === "camera" || wanted === "screen";
    elisa.choose_video(VIDEO[wanted]);
    notify("");
    return wanted;
  }

  async function chooseAudio(select, before) {
    const wanted = select.value;
    try {
      if (wanted === "microphone") await microphone.start(elisa.sample_rate());
      else microphone.stop();
    } catch (failure) {
      notify(`The microphone could not be used: ${failure.message}`);
      select.value = before;
      return before;
    }
    microphoneRuns = wanted === "microphone";
    elisa.choose_audio(AUDIO[wanted]);
    notify("");
    return wanted;
  }

  let videoChoice = "pattern";
  let audioChoice = "tone";
  find("video-source").addEventListener("change", async (event) => { videoChoice = await chooseVideo(event.target, videoChoice); });
  find("audio-source").addEventListener("change", async (event) => { audioChoice = await chooseAudio(event.target, audioChoice); });

  // Typed text.
  find("say").addEventListener("submit", (event) => {
    event.preventDefault();
    const line = find("line").value;
    const bytes = new TextEncoder().encode(`${line}\n`);
    if (bytes.length > elisa.characters_room()) {
      notify("That line is longer than one step can carry. Send it in parts.");
      return;
    }
    bytesAt(elisa.characters_pointer(), bytes.length).set(bytes);
    elisa.typed_more(bytes.length);
    const sent = document.createElement("li");
    sent.textContent = line;
    find("sent").prepend(sent);
    while (find("sent").children.length > KEPT_LINES) find("sent").lastChild.remove();
    find("line").value = "";
    notify("");
  });
  find("clear").addEventListener("click", () => written.clear());

  // One step: gather, let the module fill and number the records, show, send.
  function step() {
    if (pictureRuns) picture.copyInto(bytesAt(elisa.frame_pointer(), frameBytes));
    if (microphoneRuns) microphone.take(new Float32Array(elisa.memory.buffer, elisa.microphone_pointer(), samplesPerStep));
    const sent = elisa.step();
    draw(frameContext, elisa.frame_pointer(), frameWidth, frameHeight);
    draw(scopeContext, elisa.scope_pointer(), scopeWidth, scopeHeight);
    find("level").style.width = `${(elisa.sound_peak() / 32767) * 100}%`;
    find("step").textContent = elisa.next_step();
    connection.send(bytesAt(elisa.outbound_pointer(), sent));
  }

  // Steps keep the agent's pace on average. A step is skipped, not made up
  // for, while the page is hidden or the agent has fallen behind, so that
  // nothing typed is lost and no backlog builds.
  const interval = 1000 / stepsPerSecond;
  let due = performance.now();
  function tick() {
    const now = performance.now();
    if (now - due > interval * 4) due = now;
    if (connection.behind) {
      find("status").textContent = "Waiting for the agent to catch up…";
      due = now + interval;
    } else if (now >= due) {
      step();
      due += interval;
      if (connection.open && find("status").textContent.startsWith("Waiting")) showLink();
    }
    setTimeout(tick, Math.max(0, due - performance.now()));
  }

  showLink();
  connection.seek(find("address").value.trim());
  showLink();
  tick();
}

start().catch((failure) => {
  find("status").textContent = "Not running";
  notify(`The page could not start: ${failure.message}. Build the module with \`elisapkg build\` and open the page over HTTP.`);
});
