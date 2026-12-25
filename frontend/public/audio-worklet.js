// The sound of a voice call, both ways, on the browser's audio thread. Used by client/live-link.mjs.

const MIC_RATE = 16000;
const MIC_CHUNK = 640; // 40 ms

/** Microphone -> 16 kHz PCM16 chunks. */
class Mic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / MIC_RATE;
    this.at = this.sum = this.count = this.length = 0;
    this.chunk = new Int16Array(MIC_CHUNK);
  }
  process([input]) {
    // ponytail: averages neighbouring samples instead of a real low-pass filter; add one if hissy rooms confuse Gemini.
    for (const x of input[0] || []) {
      this.sum += x;
      this.count++;
      for (this.at++; this.at >= this.step; this.at -= this.step) this.push(this.count ? this.sum / this.count : x);
    }
    return true;
  }
  push(x) {
    this.sum = this.count = 0;
    this.chunk[this.length++] = Math.max(-1, Math.min(1, x)) * 32767;
    if (this.length < MIC_CHUNK) return;
    this.port.postMessage(this.chunk.buffer, [this.chunk.buffer]);
    this.chunk = new Int16Array(MIC_CHUNK);
    this.length = 0;
  }
}

/** PCM16 chunks -> speaker. Messages: { sound: ArrayBuffer, rate }, or { flush: true } to fall silent at once. */
class Speaker extends AudioWorkletProcessor {
  constructor() {
    super();
    this.rate = 24000;
    this.clear();
    this.port.onmessage = ({ data }) => {
      if (data.flush) return this.clear();
      this.rate = data.rate;
      this.queue.push(new Int16Array(data.sound));
    };
  }
  clear() {
    this.queue = [];
    this.read = this.from = this.to = this.between = 0;
  }
  next() {
    if (this.queue.length === 0) return 0;
    const x = this.queue[0][this.read++] / 32768;
    if (this.read >= this.queue[0].length) {
      this.queue.shift();
      this.read = 0;
    }
    return x;
  }
  process(_inputs, [output]) {
    for (let i = 0; i < output[0].length; i++) {
      for (this.between += this.rate / sampleRate; this.between >= 1; this.between--) {
        this.from = this.to;
        this.to = this.next();
      }
      output[0][i] = this.from + (this.to - this.from) * this.between;
    }
    return true;
  }
}

registerProcessor('mic', Mic);
registerProcessor('speaker', Speaker);
