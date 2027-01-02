/**
 * The office's clock: the live read with the mail of the last minute, or a day played again (Seyi, 2026-12-26: "are the
 * mail animations here realtime/legit? can I replay?"). Every envelope is one message, flown once, when it was sent. The
 * live read comes once a minute, so its mail is flown a minute late, spaced as it was.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "@context/organization/host/draw";
import type { OrgLiveMail, OrgLiveSnapshot } from "../../office/officeModel";
import { dayStart, dayWindow, dayWords, eventsPerHour, firstDay, replayAt, stepDay, type OrgReplay } from "../../office/officeReplay";
import { LIVE_EVERY_MS } from "../useOrgData";

export type AskReplay = (from: number, to: number) => Promise<OrgReplay | null>;
export interface Flight {
  readonly key: string;
  readonly from: string;
  readonly to: string;
}
/** At most this many in the air: a busy hour is a few envelopes, not a cloud, so past it some are not drawn. */
export const MOST_FLIGHTS = 10;
/** A trip across the office is something live to watch, not a change to follow, so it is slow. */
export const TRIP_MS = motion.highlightMs * 1.6;
const DAY = 24 * 3_600_000;
/** Played, a day takes three minutes: this much of it each tick. */
export const PLAY_STEP_MS = 2 * 60_000;
export const PLAY_TICK_MS = 250;

/** The mail of `(after, until]` that goes from one desk to another, oldest first. Mail from nobody here has no desk to leave. */
export function flightsIn(mail: readonly OrgLiveMail[], desks: ReadonlyMap<string, string>, after: number, until: number): (Flight & { at: number })[] {
  return mail
    .filter(({ at }) => at > after && at <= until)
    .flatMap(({ from, to, at }) => {
      const [a, b] = [desks.get(from ?? ""), desks.get(to)];
      return a === undefined || b === undefined || a === b ? [] : [{ key: `${at}:${a}:${b}`, from: a, to: b, at }];
    })
    .sort((a, b) => a.at - b.at);
}

/** The envelopes in the air, each until it lands, and how to send more. */
export function useFlights() {
  const [flights, setFlights] = useState<readonly Flight[]>([]);
  const later = useRef(new Set<ReturnType<typeof setTimeout>>());
  const send = useCallback((more: readonly Flight[]) => {
    if (more.length === 0) return;
    setFlights((was) => [...was, ...more.filter((each) => !was.some(({ key }) => key === each.key))].slice(0, MOST_FLIGHTS));
    const sent = new Set(more.map(({ key }) => key));
    const timer = setTimeout(() => {
      later.current.delete(timer);
      setFlights((was) => was.filter(({ key }) => !sent.has(key)));
    }, TRIP_MS);
    later.current.add(timer);
  }, []);
  const clear = useCallback(() => setFlights((was) => (was.length === 0 ? was : [])), []);
  useEffect(() => {
    const timers = later.current;
    return () => timers.forEach((timer) => clearTimeout(timer));
  }, []);
  return { flights, send, clear };
}

/** Sends each message of the live read a minute after it was sent. Nothing while `on` is false. */
export function useLiveMail(live: OrgLiveSnapshot | null, desks: ReadonlyMap<string, string>, on: boolean, send: (flights: readonly Flight[]) => void): void {
  const seen = useRef<number | null>(null);
  const at = useRef(desks);
  at.current = desks;
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    if (live === null || !on) return;
    const after = Math.max(seen.current ?? 0, live.at - LIVE_EVERY_MS);
    seen.current = live.at;
    for (const { at: sent, ...flight } of flightsIn(live.mail, at.current, after, live.at)) {
      const timer = setTimeout(() => {
        timers.current.delete(timer);
        send([flight]);
      }, sent - after);
      timers.current.add(timer);
    }
  }, [live, on, send]);
  useEffect(() => {
    const waiting = timers.current;
    return () => {
      for (const timer of waiting) clearTimeout(timer);
      waiting.clear();
    };
  }, [on]);
}

/** How long a day stays picked before it is asked for. */
const SETTLE_MS = 400;

/** A day of the office to play again: the last 24 hours, or a day before. */
export function useReplay(ask: AskReplay | undefined, desks: ReadonlyMap<string, string>, send: (flights: readonly Flight[]) => void, clear: () => void) {
  const [on, setOn] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  /** The day's midnight; null is the last 24 hours. */
  const [day, setDay] = useState<number | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  /** The last day read. It stays on the desks while the next one is asked for. */
  const [ready, setReady] = useState<OrgReplay | null>(null);
  const [tries, setTries] = useState(0);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const span = useMemo(() => (day === null ? { from: now - DAY, to: now } : dayWindow(day, now)), [day, now]);

  useEffect(() => {
    if (!on || ask === undefined) return;
    let current = true;
    setState("loading");
    setPlaying(false);
    const done = (answer: OrgReplay | null) => {
      if (!current) return;
      setReady(answer);
      setT(span.from);
      setState(answer === null ? "failed" : "ready");
      setPlaying(answer !== null);
    };
    // Pressing Earlier five times asks for the fifth day only.
    const timer = setTimeout(() => void ask(span.from, span.to).then(done, () => done(null)), day === null ? 0 : SETTLE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [on, ask, span, day, tries]);

  const mail = useMemo(() => (ready?.events ?? []).flatMap((event) => (event.kind === "mail" ? [event] : [])), [ready]);
  useEffect(() => {
    if (!on || !playing || ready === null) return;
    const timer = setTimeout(() => {
      const next = Math.min(ready.to, t + PLAY_STEP_MS);
      send(flightsIn(mail, desks, t, next));
      setT(next);
      if (next >= ready.to) setPlaying(false);
    }, PLAY_TICK_MS);
    return () => clearTimeout(timer);
  }, [on, playing, ready, t, mail, desks, send]);

  const jump = (to: number) => {
    clear();
    setT(Math.max(span.from, Math.min(span.to, to)));
  };
  const today = dayStart(now);
  return {
    on,
    /** Whether there is anything to ask. */
    can: ask !== undefined,
    setOn: (next: boolean) => {
      if (next === on) return;
      clear();
      setReady(null);
      setNow(Date.now());
      setDay(null);
      setOn(next);
    },
    state,
    again: () => setTries((n) => n + 1),
    snapshot: useMemo(() => (on && ready !== null ? replayAt(ready, t) : null), [on, ready, t]),
    hours: useMemo(() => (ready === null ? [] : eventsPerHour(ready)), [ready]),
    span,
    t,
    jump,
    playing,
    ended: ready !== null && t >= ready.to,
    toggle: () => {
      if (!playing && ready !== null && t >= ready.to) jump(span.from);
      // Paused, nothing goes on moving.
      if (playing) clear();
      setPlaying(!playing);
    },
    truncated: ready?.truncated === true,
    said: day === null ? "Last 24 hours" : dayWords(day, now),
    earlier: day !== null && day <= firstDay(now) ? null : () => (clear(), setDay(stepDay(day ?? today, -1, now))),
    later: day === null ? null : () => (clear(), setDay(day >= stepDay(today, -1, now) ? null : stepDay(day, 1, now))),
  };
}
export type Replay = ReturnType<typeof useReplay>;
