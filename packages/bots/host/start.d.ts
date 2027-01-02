import type { Machine } from "./server";

/** The page passes a listed computer back for its status words. */
interface Labels {
  computerStatus(machine: Machine): { words: string };
}
export const computerStatus: Labels["computerStatus"];
export function agoLabel(at: string): string;
export function timeLabel(at: string, now?: number): string;
