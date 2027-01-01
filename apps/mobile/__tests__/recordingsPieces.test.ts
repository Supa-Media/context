import { describe, expect, test } from "@jest/globals";
import { LONGEST_PIECE_MS, pieceBytes, SHORTEST_PIECE_MS } from "@context/recordings/pauseCut";

/** Where a recording is cut into the pieces a speech model hears one at a time. */

const format = { dataOffset: 44, sampleRate: 16_000, channels: 1, bitDepth: 16 };
const MS = 32;

/** Sound at one loudness for a while, one after another: [loudness, milliseconds]. */
function sound(...parts: [number, number][]): Uint8Array {
  const samples = parts.flatMap(([loud, ms]) => Array.from({ length: ms * 16 }, (_, i) => Math.round(loud * Math.sin(i / 7))));
  return new Uint8Array(Int16Array.from(samples).buffer);
}
const pieces = (pcm: Uint8Array) => {
  const lengths: number[] = [];
  for (let at = 0; at < pcm.length;) {
    const length = pieceBytes(pcm.subarray(at, at + LONGEST_PIECE_MS * MS), format, true);
    lengths.push(length / MS);
    at += length;
  }
  return lengths;
};

describe("where a piece ends", () => {
  test("in the pause, so no word is split", () => {
    const [first] = pieces(sound([8000, 6_200], [40, 500], [8000, 6_000]));
    expect(first).toBeGreaterThan(6_200);
    expect(first).toBeLessThan(6_700);
  });

  test("as soon as the pause is heard, so words do not wait for ten seconds", () => {
    expect(pieceBytes(sound([8000, 6_200], [40, 300]), format, false)).toBeGreaterThan(6_200 * MS);
    expect(pieceBytes(sound([8000, 6_200]), format, false)).toBe(0);
  });

  test("a pause before five seconds is left inside the piece", () => {
    const [first] = pieces(sound([8000, 3_000], [40, 500], [8000, 4_000], [40, 500], [8000, 3_000]));
    expect(first).toBeGreaterThan(7_500);
  });

  test("a gap too short for a breath does not end one", () => {
    expect(pieces(sound([8000, 6_000], [40, 120], [8000, 2_000]))).toEqual([8_120]);
  });

  test("in a loud room with no pause, at the quietest spot", () => {
    const [first] = pieces(sound([8000, 7_000], [5000, 400], [8000, 6_000]));
    expect(first).toBeGreaterThan(7_000);
    expect(first).toBeLessThan(7_400);
  });

  test("silence and steady sound are whole pieces", () => {
    expect(pieces(sound([0, 23_000]))).toEqual([10_000, 10_000, 3_000]);
  });

  test("nothing is lost and nothing is cut inside a sample", () => {
    const pcm = sound([8000, 7_013], [30, 411], [9000, 9_377], [20, 300], [7000, 12_001]);
    const lengths = pieces(pcm);
    expect(lengths.reduce((a, b) => a + b, 0) * MS).toBe(pcm.length);
    for (const [at, each] of lengths.entries()) {
      expect((each * MS) % 2).toBe(0);
      expect(each).toBeLessThanOrEqual(LONGEST_PIECE_MS);
      if (at < lengths.length - 1) expect(each).toBeGreaterThanOrEqual(SHORTEST_PIECE_MS);
    }
  });

  test("the same place whenever it is looked at, which is what recovery after a crash relies on", () => {
    for (const pcm of [
      sound([8000, 6_200], [40, 500], [8000, 6_000]), sound([8000, 7_000], [5000, 400], [8000, 6_000]),
      sound([8000, 5_600], [40, 300], [8000, 900], [10, 800], [8000, 9_000]), sound([0, 12_000]),
    ]) {
      const atOnce = pieceBytes(pcm.subarray(0, LONGEST_PIECE_MS * MS), format, true);
      for (const every of [50, 500, 730]) {
        let live = 0;
        for (let heard = every; !live; heard += every) {
          live = pieceBytes(pcm.subarray(0, Math.min(heard, LONGEST_PIECE_MS) * MS), format, false);
        }
        expect([every, live]).toEqual([every, atOnce]);
      }
    }
  });
});
