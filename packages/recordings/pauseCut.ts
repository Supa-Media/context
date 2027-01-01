import { alignToFrame, frameBytes, pcmBytesForMs, type PcmFormat } from "./wav";

/**
 * WHERE ONE PIECE OF A RECORDING ENDS.
 *
 * Each piece is turned into words alone, with nothing of the piece before it. Three seconds cut wherever they fell
 * split words in half and left a speech model too little to tell even which language it was hearing: one English
 * recording came back in Portuguese, German, Spanish and Dutch. So a piece is long enough to understand, and ends
 * where the speaker stopped for breath.
 */

/** Nothing shorter is cut, except the end of a recording. */
export const SHORTEST_PIECE_MS = 5_000;
/** Nobody waits longer than this for words, even when nobody pauses. */
export const LONGEST_PIECE_MS = 10_000;

const STEP_MS = 50;
/** Long enough to be a breath, and not the gap inside a word such as "stop". */
const PAUSE_STEPS = 5;
/** A pause is this much quieter than the speech before it. Louder rooms never get there, and use the quietest spot. */
const PAUSE_SHARE = 0.25;

/**
 * How many bytes the next piece takes from `pcm`, or 0 when it is too early to say.
 *
 * Only the bytes decide, never when they were looked at, so recovery after a crash cuts where the recorder did.
 * `final` means nothing more is coming, so a rest short of a whole piece is taken as it is.
 */
export function pieceBytes(pcm: Uint8Array, format: PcmFormat, final: boolean): number {
  const whole = alignToFrame(pcm.length, format);
  const step = pcmBytesForMs(STEP_MS, format);
  const shortest = pcmBytesForMs(SHORTEST_PIECE_MS, format);
  const longest = pcmBytesForMs(LONGEST_PIECE_MS, format);
  if (whole >= shortest && step > 0) {
    const loud = Math.sqrt(power(pcm, 0, shortest, format));
    const quiet: number[] = [];
    let best = { at: longest, sum: Infinity };
    for (let end = shortest + step; end <= Math.min(whole, longest); end += step) {
      quiet.push(power(pcm, end - step, end, format));
      if (quiet.length > PAUSE_STEPS) quiet.shift();
      if (quiet.length < PAUSE_STEPS) continue;
      const middle = alignToFrame(end - (PAUSE_STEPS * step) / 2, format);
      if (loud > 0 && quiet.every(each => Math.sqrt(each) < loud * PAUSE_SHARE)) return middle;
      const sum = quiet.reduce((a, b) => a + b, 0);
      if (loud > 0 && sum < best.sum) best = { at: middle, sum };
    }
    if (whole >= longest) return best.at;
  }
  return final ? whole : 0;
}

/** Mean square of the first channel. Only 16-bit samples are measured; any other depth has no quiet spot to find. */
function power(pcm: Uint8Array, from: number, to: number, format: PcmFormat): number {
  if (format.bitDepth !== 16) return 0;
  const frame = frameBytes(format);
  let sum = 0, count = 0;
  for (let at = from; at + 1 < to; at += frame) {
    const sample = (((pcm[at] ?? 0) | ((pcm[at + 1] ?? 0) << 8)) << 16) >> 16;
    sum += sample * sample;
    count++;
  }
  return count ? sum / count : 0;
}
