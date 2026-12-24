/**
 * How a bot's eyes move while it works (Dev, 2026-12-23: "maybe animating the bots image"): a look to the left, one to
 * the right, a rest and a blink, every 4 seconds. A live indicator, so it may loop (UI guide, section 6); each move is
 * 280 ms on the app's one curve, and under reduced motion nothing moves.
 */

import { useEffect, useState } from "react";
import { Easing } from "react-native";
import { motion } from "../../design/tokens";
import { useReducedMotion } from "../../design/useReducedMotion";
import type { Eye } from "./botCharacterShapes";

/** `turn`: -1 is all the way left, 1 all the way right. `open`: 1 is open, near 0 shut. */
export interface Look {
  turn: number;
  open: number;
}
export const AT_REST: Look = { turn: 0, open: 1 };
export const LOOP_MS = 4000;
const FRAME_MS = 32;
/** One turn of the eyes. A bot working is live, so its loop keeps its own beat and none of the three speeds (`tokens/motion.ts`). */
const TURN_MS = 280;
const SHUT = 0.08;

/** Each move: when it starts, how long it takes, and what it goes from and to. Between two moves nothing changes. */
const MOVES: readonly { at: number; ms: number; key: keyof Look; from: number; to: number }[] = [
  { at: 400, ms: TURN_MS, key: "turn", from: 0, to: -1 },
  { at: 1520, ms: TURN_MS, key: "turn", from: -1, to: 1 },
  { at: 2640, ms: TURN_MS, key: "turn", from: 1, to: 0 },
  { at: 3400, ms: 120, key: "open", from: 1, to: SHUT },
  { at: 3520, ms: 120, key: "open", from: SHUT, to: 1 },
];
const ease = Easing.bezier(...motion.easeBezier);

/** The look `ms` into the loop, and how long until it next changes. */
export function lookAt(ms: number): Look & { next: number } {
  const time = ((ms % LOOP_MS) + LOOP_MS) % LOOP_MS;
  const look = { ...AT_REST };
  for (const move of MOVES) {
    if (time < move.at) return { ...look, next: move.at - time };
    const done = Math.min(1, (time - move.at) / move.ms);
    look[move.key] = move.from + (move.to - move.from) * ease(done);
    if (done < 1) return { ...look, next: FRAME_MS };
  }
  return { ...look, next: LOOP_MS - time };
}

/** The look now, drawn again only while something moves. */
export function useWorkingLook(working: boolean): Look {
  const reduced = useReducedMotion();
  const [look, setLook] = useState<Look>(AT_REST);
  const moving = working && !reduced;
  useEffect(() => {
    if (!moving) {
      setLook(AT_REST);
      return;
    }
    const start = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const step = () => {
      const { next, ...now } = lookAt(Date.now() - start);
      setLook(now);
      timer = setTimeout(step, next);
    };
    step();
    return () => clearTimeout(timer);
  }, [moving]);
  return look;
}

/** Where an eye's pupil is drawn at a look: never past the white of its eye. */
export function pupilAt([x, , rx, , px, , r]: Eye, turn: number): number {
  const reach = Math.max(0, rx - r - 2);
  return turn < 0 ? px + (x - reach - px) * -turn : px + (x + reach - px) * turn;
}
