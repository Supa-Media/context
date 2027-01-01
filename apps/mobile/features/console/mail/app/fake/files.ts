/** Files kept in memory, for tests and the screenshots page: a picture and a sheet are there from the start. */

import { officeArt } from "../../../../design/tokens/officeColors";
import type { FilesPort, Held, Stored } from "../data/attachments";

export const FAKE_PICTURE = "upload-0a1b2c3d4e5f6071.png";
export const FAKE_SHEET = `file-${"4d".repeat(16)}.csv`;

/** A drawing of a slipway, as a picture file. */
const { window: sky, glowOff: sea, desk: timber, coffeeInk: sail, boardSub: hull } = officeArt;
const SLIPWAY =
  `<svg xmlns='http://www.w3.org/2000/svg' width='640' height='420'><rect width='640' height='420' fill='${sky}'/><rect y='270' width='640' height='150' fill='${sea}'/><path d='M40 250 L460 330 L460 360 L40 290 Z' fill='${timber}'/><path d='M120 232 q90 60 210 40 l-14 44 q-120 20 -182 -30 Z' fill='${hull}'/><path d='M210 262 V120 l70 110 Z' fill='${sail}'/></svg>`;

/** `wait` is how long one takes to store, and `until` holds every one back until it settles; `problem` refuses every one. */
export function fakeFiles({ wait = 0, until, problem = null }: { wait?: number; until?: Promise<void>; problem?: string | null } = {}): FilesPort & { stored: { type: string; leaf: string; size: number }[] } {
  const held = new Map<string, Held>([
    [FAKE_PICTURE, new Blob([SLIPWAY], { type: "image/svg+xml" })],
    [FAKE_SHEET, new Blob(["part,count\nbolt,12\n"], { type: "text/csv" })],
  ]);
  const stored: { type: string; leaf: string; size: number }[] = [];
  return {
    stored,
    store: async (file, type): Promise<Stored> => {
      if (wait > 0) await new Promise((done) => setTimeout(done, wait));
      await until;
      if (problem !== null) return { ok: false, problem };
      const n = (stored.length + 1).toString(16).padStart(32, "0");
      const leaf = type.startsWith("image/") ? `upload-${n.slice(16)}.png` : `file-${n}.${type === "application/pdf" ? "pdf" : "txt"}`;
      stored.push({ type, leaf, size: file.size });
      held.set(leaf, file);
      return { ok: true, leaf };
    },
    read: async (_note, leaf) => (held.get(leaf) as Blob | undefined) ?? null,
  };
}
