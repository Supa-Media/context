/**
 * Keeps Agent Mail and its address in step (Seyi, 2026-12-22: "refreshing keeps you in the mail view"). What someone
 * opens is a step Back returns from; what the page does by itself, or a search being typed, changes the step they are on.
 *
 * An address that arrives from outside (a refresh, Back, a link) is opened: what this visit has shown before at once,
 * and a chat after the server has said which one its note is. A note that isn't mail, isn't there or isn't theirs opens
 * as a page beside Asks, which says what the console says of it.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { MAIL_HOME, readBack, sameAddress, type MailAddress } from "../../mailPage/mailAddress";
import type { MailPorts } from "../ports";
import { addressOf, askedAt, foundAt, placedAt, showingOf, type Showing } from "./address";
import type { MailState, MailStore } from "./store";

/** How many steps of this visit are kept to go back to without asking. */
const KEEP = 60;
const said = (address: MailAddress) => JSON.stringify(address);

export interface AddressPort {
  /** What the address asks for now. */
  current: MailAddress;
  go(to: MailAddress, how: "push" | "replace"): void;
}

export interface Following {
  /** A chat is being looked up, or could not be. */
  finding: "looking" | "failed" | null;
  retry: () => void;
  /** The next change is the page's own, not a step someone took. */
  quietly: () => void;
}

export function useMailAddress(
  ports: Pick<MailPorts, "address" | "api" | "chatWith" | "sides">,
  store: Pick<MailStore, "place">,
  state: MailState,
  showing: Showing,
  list: boolean,
  /** Draw this. `lone`: a chat just opened, so its only thread opens by itself. */
  show: (next: Showing, lone: boolean) => void,
): Following {
  const { address, api, chatWith, sides } = ports;
  const [finding, setFinding] = useState<Following["finding"]>(() => (address !== undefined && showingOf(address.current, list).chat ? "looking" : null));
  const quiet = useRef(true);
  /** A step was taken before its address could be said. */
  const owed = useRef(false);
  /** What the page shows, as an address, and the ones written that have not come back yet. */
  const at = useRef<MailAddress>(address?.current ?? MAIL_HOME);
  const sent = useRef<string[]>([]);
  const before = useRef(new Map<string, Showing>());
  const turn = useRef(0);
  const drawing = useRef(show);
  drawing.current = show;
  const known = useRef({ state, sides });
  known.current = { state, sides };

  const open = useCallback(
    async (to: MailAddress) => {
      const mine = (turn.current += 1);
      const current = () => turn.current === mine;
      const draw = (next: Showing, lone = false) => {
        quiet.current = true;
        drawing.current(next, lone);
      };
      const { chat, ...first } = showingOf(to, list);
      // What is already here (the copy saved from last time, most often) says which chat it is before the server does.
      const here = chat ? placedAt(to, known.current.state, known.current.sides) : null;
      setFinding(chat && here === null ? "looking" : null);
      if (here !== null) {
        const next = foundAt(to, first, here);
        return draw(next, next.open === null);
      }
      draw(first);
      if (!chat) return;
      try {
        if (to.to !== null) {
          const { found } = await api.search("");
          const party = found.find((each) => each.id === to.to);
          if (!current()) return;
          setFinding(null);
          draw({ ...first, place: party !== undefined ? { kind: "chat", chat: chatWith(party.id), parties: [party] } : list ? null : { kind: "asks" } });
          return;
        }
        const there = await api.chat(to.note!);
        if (!current()) return;
        setFinding(null);
        if (there === null) return draw({ ...first, place: { kind: "asks" }, asked: askedAt(to.note!) });
        const next = foundAt(to, first, { chat: there.chat, with: there.with, thread: to.thread === null ? null : `${there.note_id}:${to.thread}` });
        draw(next, next.open === null);
      } catch {
        if (current()) setFinding("failed");
      }
    },
    [api, chatWith, list],
  );

  // A list that lands while the server is still being asked can say it first.
  const listed = finding === "looking" ? placedAt(at.current, state, sides) : null;
  useEffect(() => {
    if (listed === null) return;
    turn.current += 1;
    setFinding(null);
    quiet.current = true;
    const next = foundAt(at.current, showingOf(at.current, list), listed);
    drawing.current(next, next.open === null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each lookup it answers.
  }, [listed === null]);

  // What is showing changed: the address follows.
  const shown = address === undefined ? null : addressOf(showing, state, list);
  const now = shown === null ? null : readBack(shown);
  const words = now === null ? null : said(now);
  const step = [showing.view, JSON.stringify(showing.place?.kind === "chat" ? showing.place.chat : (showing.place?.kind ?? null)), showing.open?.thread, showing.asked?.page.workspace, showing.asked?.page.path, showing.page?.workspace, showing.page?.path, showing.find !== null].join("|");
  const stepWas = useRef(step);
  useEffect(() => {
    const moved = stepWas.current !== step;
    stepWas.current = step;
    if (address === undefined) return;
    if (finding !== null) {
      // Someone chose something else while a chat was being looked up.
      if (!moved || quiet.current) return;
      turn.current += 1;
      setFinding(null);
      owed.current = true;
      return;
    }
    const taken = (moved && !quiet.current) || owed.current;
    if (now === null) {
      owed.current = taken;
      return;
    }
    owed.current = false;
    const { open: thread, place } = showing;
    if (now.note !== null && thread !== null) store.place(now.note, { chat: thread.chat, with: thread.parties, note_id: thread.thread.slice(0, thread.thread.lastIndexOf(":")) });
    else if (now.note !== null && place?.kind === "chat") store.place(now.note, { chat: place.chat, with: place.parties, note_id: null });
    before.current.delete(words!);
    before.current.set(words!, showing);
    if (before.current.size > KEEP) before.current.delete(before.current.keys().next().value!);
    if (sameAddress(now, at.current)) return;
    at.current = now;
    sent.current.push(words!);
    address.go(now, taken ? "push" : "replace");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `words` and `step` are what is showing.
  }, [words, step, finding]);

  useEffect(() => void (quiet.current = false));

  // The address changed, looked at after the above, so what it draws is still quiet when it lands. One of this page's own coming back is nothing new; anything else is opened.
  const asked = address === undefined ? null : said(address.current);
  const first = useRef(true);
  useEffect(() => {
    if (asked === null) return;
    const to = JSON.parse(asked) as MailAddress;
    if (first.current) {
      first.current = false;
      if (!sameAddress(to, MAIL_HOME)) void open(to);
      return;
    }
    const mine = sent.current.indexOf(asked);
    if (mine >= 0) return void sent.current.splice(0, mine + 1);
    sent.current = [];
    if (sameAddress(to, at.current)) return;
    at.current = to;
    owed.current = false;
    const was = before.current.get(asked);
    if (was === undefined) return void open(to);
    turn.current += 1;
    setFinding(null);
    quiet.current = true;
    drawing.current(was, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new address opens anything.
  }, [asked]);

  return { finding, retry: () => void open(at.current), quietly: () => void (quiet.current = true) };
}
