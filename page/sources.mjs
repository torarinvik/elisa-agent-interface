// Pictures and sound from this computer: a camera or a shared screen, and a
// microphone. The page copies from them into the module's buffers once a step.

// A camera or a shared screen, scaled to fit a frame of the agent's size.
export class Picture {
  #video = document.createElement("video");
  #canvas;
  #context;

  constructor(width, height) {
    this.#canvas = new OffscreenCanvas(width, height);
    this.#context = this.#canvas.getContext("2d", { willReadFrequently: true });
    this.#video.muted = true;
    this.#video.playsInline = true;
  }

  // Start showing `kind`, "camera" or "screen". `ended` is called when the
  // person or the browser stops it from outside the page.
  async start(kind, ended) {
    const stream = kind === "screen"
      ? await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
      : await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    this.stop();
    stream.getVideoTracks()[0].addEventListener("ended", ended);
    this.#video.srcObject = stream;
    await this.#video.play();
  }

  stop() {
    this.#video.srcObject?.getTracks().forEach((track) => track.stop());
    this.#video.srcObject = null;
  }

  // Write the newest picture over all of `frame`, whole and centred on black.
  // Returns false while there is no picture yet, leaving `frame` as it is.
  copyInto(frame) {
    const { videoWidth, videoHeight } = this.#video;
    if (!videoWidth || !videoHeight) return false;
    const { width, height } = this.#canvas;
    const scale = Math.min(width / videoWidth, height / videoHeight);
    const shownWidth = videoWidth * scale;
    const shownHeight = videoHeight * scale;
    this.#context.fillStyle = "#000";
    this.#context.fillRect(0, 0, width, height);
    this.#context.drawImage(this.#video, (width - shownWidth) / 2, (height - shownHeight) / 2, shownWidth, shownHeight);
    frame.set(this.#context.getImageData(0, 0, width, height).data);
    return true;
  }
}

// A microphone, heard at the agent's sample rate.
export class Microphone {
  #blocks = [];
  #waiting = 0;
  #inHand = false;
  #context = null;
  #stream = null;

  async start(sampleRate) {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      video: false,
    });
    this.stop();
    try {
      this.#context = new AudioContext({ sampleRate });
      await this.#context.audioWorklet.addModule(new URL("./microphone-worklet.js", import.meta.url));
      const tap = new AudioWorkletNode(this.#context, "microphone-tap", { numberOfInputs: 1, numberOfOutputs: 0 });
      tap.port.onmessage = (message) => {
        this.#blocks.push(message.data);
        this.#waiting += message.data.length;
      };
      this.#context.createMediaStreamSource(stream).connect(tap);
      this.#stream = stream;
    } catch (failure) {
      stream.getTracks().forEach((track) => track.stop());
      this.stop();
      throw failure;
    }
  }

  stop() {
    this.#stream?.getTracks().forEach((track) => track.stop());
    this.#context?.close();
    this.#stream = null;
    this.#context = null;
    this.#blocks = [];
    this.#waiting = 0;
    this.#inHand = false;
  }

  // Fill `samples` with the oldest sound not yet taken, and with silence
  // where the microphone has not come that far. The browser delivers sound
  // in small blocks that do not line up with steps, so half a step is kept
  // in hand before the first sample is taken and again after running dry.
  // Sound more than four steps old is let go, so that what the agent hears
  // stays close to now.
  take(samples) {
    while (this.#waiting > samples.length * 4) this.#waiting -= this.#blocks.shift().length;
    if (!this.#inHand && this.#waiting < samples.length * 1.5) {
      samples.fill(0);
      return;
    }
    this.#inHand = this.#waiting >= samples.length;
    let filled = 0;
    while (filled < samples.length && this.#blocks.length > 0) {
      const block = this.#blocks[0];
      const taken = Math.min(block.length, samples.length - filled);
      samples.set(block.subarray(0, taken), filled);
      filled += taken;
      this.#waiting -= taken;
      if (taken === block.length) this.#blocks.shift();
      else this.#blocks[0] = block.subarray(taken);
    }
    samples.fill(0, filled);
  }
}
