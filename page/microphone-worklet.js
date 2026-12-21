// Runs on the browser's audio thread and hands each block of microphone
// samples it is given to the page.
class MicrophoneTap extends AudioWorkletProcessor {
  process(inputs) {
    const heard = inputs[0]?.[0];
    if (heard) this.port.postMessage(heard.slice());
    return true;
  }
}

registerProcessor("microphone-tap", MicrophoneTap);
