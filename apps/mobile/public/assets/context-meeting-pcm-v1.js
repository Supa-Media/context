/* global AudioWorkletProcessor, sampleRate, registerProcessor */
// Write-only tap on the same mixed stream as MediaRecorder. No speaker output.
// Downmix and average to 16 kHz so each independent 100 ms write is 3200 bytes.
class MeetingCheckpoint extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Int16Array(1600);
    this.used = this.phase = this.sum = this.count = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input?.length) return true;
    for (let i = 0; i < input[0].length; i++) {
      for (const channel of input) this.sum += channel[i];
      this.count += input.length;
      this.phase += 16000;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      this.frame[this.used++] = Math.round(Math.max(-1, Math.min(1, this.sum / this.count)) * 32767);
      this.sum = this.count = 0;
      if (this.used === this.frame.length) {
        this.port.postMessage(this.frame.buffer, [this.frame.buffer]);
        this.used = 0;
        this.frame = new Int16Array(1600);
      }
    }
    return true;
  }
}
registerProcessor("context-meeting-pcm", MeetingCheckpoint);
