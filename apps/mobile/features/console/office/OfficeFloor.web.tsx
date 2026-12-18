import { createElement as h, useEffect, useMemo, useRef } from "react";
import { View } from "react-native";
import { BREAK, sayings, type CastMember } from "./officeCast";
import type { OfficeFloorProps } from "./officeFloorProps";
import { drawAvatar, drawCard, drawRoom, drawScene, headOf, hitTest, SCENE_H, SCENE_W, sceneWords, step, walkTo, type Flight, type TagRect, type Walker } from "./officeScene";

/**
 * The office floor in a browser: the mockup's canvas (`officeScene.ts`), animated as the mockup animates it. Mail of
 * the last day flies between the desks it went between, figures say what the read knows of them (asks waiting,
 * offline, a coffee break), an online bot with nothing waiting now and then walks to the break room, and Tex walks
 * the floor. A press on a figure or its tag opens that holder (`onPick`); the pointer turns to a hand over one.
 * `OfficeFloor.tsx` is the native half.
 */
export function OfficeFloor({ members, pairs, hour, selected, onPick, board, card, testID = "office-floor" }: OfficeFloorProps) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const live = useRef({ members, pairs, hour, selected, onPick, board, card });
  live.current = { members, pairs, hour, selected, onPick, board, card };
  const walkers = useRef(new Map<string, Walker>());
  const tags = useRef<TagRect[]>([]);
  const words = useMemo(() => sceneWords(members), [members]);

  // Every member keeps its walker; a member whose spot moved (a status change) walks there.
  useEffect(() => {
    const map = walkers.current;
    const ids = new Set(members.map((m) => m.id));
    for (const id of [...map.keys()]) if (!ids.has(id)) map.delete(id);
    for (const m of members) {
      const v = map.get(m.id);
      if (v === undefined) map.set(m.id, { pos: [m.at[0], m.at[1]], path: [], walking: false, bubble: null, until: 0 });
      else if (v.path.length === 0 && (Math.abs(v.pos[0] - m.at[0]) > 0.01 || Math.abs(v.pos[1] - m.at[1]) > 0.01)) walkTo(v, m.at);
    }
  }, [members]);

  useEffect(() => {
    const el = canvas.current;
    if (el === null) return;
    // The backing store matches the canvas's size on screen, so a floor drawn narrower than 1120 keeps crisp words
    // (a 1120 picture shrunk by the browser drops pixels out of every letter).
    let k = 1;
    const fit = () => {
      const shown = el.getBoundingClientRect().width || SCENE_W;
      const next = Math.max(0.5, Math.min(3, (shown / SCENE_W) * (window.devicePixelRatio || 1)));
      if (Math.abs(next - k) < 0.01 && el.width === Math.round(SCENE_W * k)) return false;
      k = next;
      el.width = Math.round(SCENE_W * k);
      el.height = Math.round(SCENE_H * k);
      return true;
    };
    fit();
    const c = el.getContext("2d");
    if (c === null) return;
    let room: HTMLCanvasElement | null = null;
    let roomKey = "";
    const buildRoom = () => {
      const r = document.createElement("canvas");
      r.width = el.width;
      r.height = el.height;
      const g = r.getContext("2d");
      if (g !== null) drawRoom(g, k, live.current.board);
      room = r;
      roomKey = JSON.stringify(live.current.board);
    };
    buildRoom();
    void document.fonts?.ready.then(() => buildRoom());
    const tex: Walker = { pos: [11.9, 5.5], path: [], walking: false, bubble: null, until: 0 };
    let texIdle = 0;
    let flights: Flight[] = [];
    let nextMail = 0;
    let nextSay = 0;
    let pairAt = 0;
    const breaks = new Map<string, { spot: number; until: number }>();
    let last = 0;
    let raf = 0;
    const frame = (ts: number) => {
      const t = ts / 1000;
      const dt = last ? Math.min(0.05, t - last) : 0.016;
      last = t;
      const now = live.current;
      if (fit() || JSON.stringify(now.board) !== roomKey) buildRoom();
      const map = walkers.current;
      // Mail: the last day's real pairs, one envelope at a time, round and round.
      if (now.pairs.length > 0 && t > nextMail && flights.length < 16) {
        const [from, to] = now.pairs[pairAt++ % now.pairs.length];
        const a = map.get(from);
        const b = map.get(to);
        if (a !== undefined && b !== undefined) flights.push({ a: headOf(a.pos), b: headOf(b.pos), t0: t, dur: 1.1 + Math.random() * 0.4 });
        nextMail = t + 0.5 + Math.random() * 0.8;
      }
      // What a figure says, from what the read knows of it.
      if (t > nextSay) {
        const speakers = now.members.filter((m) => map.has(m.id) && sayings(m).length > 0);
        if (speakers.length > 0) {
          const m = speakers[Math.floor(Math.random() * speakers.length)];
          const lines = sayings(m);
          const v = map.get(m.id)!;
          v.bubble = lines[Math.floor(Math.random() * lines.length)];
          v.until = t + 3.5;
        }
        nextSay = t + 1.6;
      }
      // An online bot with nothing waiting takes a coffee now and then, and comes back.
      for (const m of now.members) {
        const v = map.get(m.id);
        if (v === undefined) continue;
        const away = breaks.get(m.id);
        if (away !== undefined && t > away.until && v.path.length === 0) {
          breaks.delete(m.id);
          walkTo(v, m.at);
        } else if (away === undefined && m.kind === "bot" && m.status === "online" && m.waiting === 0 && v.path.length === 0 && Math.random() < dt * 0.012) {
          const taken = new Set([...breaks.values()].map((b) => b.spot));
          const spot = BREAK.findIndex((_, i) => !taken.has(i));
          if (spot >= 0) {
            breaks.set(m.id, { spot, until: t + 5 + Math.random() * 6 });
            walkTo(v, BREAK[spot]);
            v.bubble = "Coffee break";
            v.until = t + 2;
          }
        }
        step(v, dt);
      }
      // Tex walks the floor, from desk to desk.
      if (tex.path.length === 0 && t > texIdle && now.members.length > 0) {
        const m = now.members[Math.floor(Math.random() * now.members.length)];
        walkTo(tex, [m.desk[0] + 0.5, m.desk[1] + 1.3]);
        texIdle = t + 2 + Math.random() * 3;
      }
      step(tex, dt);
      flights = flights.filter((f) => t - f.t0 < f.dur);
      tags.current = drawScene(c, k, room, { members: now.members, walkers: map, tex, flights, selected: now.selected, hour: now.hour, t });
      if (now.card !== null) drawCard(c, k, now.card.title, now.card.line);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  const pointAt = (event: { clientX: number; clientY: number }) => {
    const el = canvas.current;
    if (el === null) return null;
    const r = el.getBoundingClientRect();
    const x = ((event.clientX - r.left) * SCENE_W) / r.width;
    const y = ((event.clientY - r.top) * SCENE_H) / r.height;
    return hitTest(x, y, live.current.members, walkers.current, tags.current);
  };

  return (
    <View style={{ width: "100%", aspectRatio: SCENE_W / SCENE_H }} testID={testID}>
      {h("canvas", {
        ref: canvas,
        role: "img",
        "aria-label": words,
        "data-testid": `${testID}-canvas`,
        onClick: (event: MouseEvent) => {
          const id = pointAt(event);
          if (id !== null) live.current.onPick(id);
        },
        onMouseMove: (event: MouseEvent) => {
          const el = canvas.current;
          if (el !== null) el.style.cursor = pointAt(event) === null ? "default" : "pointer";
        },
        style: { display: "block", width: "100%", height: "100%", imageRendering: "pixelated" },
      })}
    </View>
  );
}

/** The bottleneck's figure, large, as the mockup's card draws it. */
export function OfficeAvatar({ member, size = 48 }: { member: CastMember; size?: number }) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const el = canvas.current;
    const c = el?.getContext("2d");
    if (el == null || c == null) return;
    let raf = 0;
    const frame = (ts: number) => {
      drawAvatar(c, 2, member, ts / 1000);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [member]);
  return h("canvas", { ref: canvas, width: 96, height: 96, "aria-hidden": true, style: { width: size, height: size, flex: "none", imageRendering: "pixelated" } });
}
