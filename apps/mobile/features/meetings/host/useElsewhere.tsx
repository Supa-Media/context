import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";

import { currentAccount } from "../../offline/account";
import { openStore } from "../../offline/store";
import type { PastMeeting } from "../pastMeetings";
import { meetingKeys, parseMeetingKey } from "../keys";
import { isMeetingId } from "../protocol";
import { recordings } from "../recordings";
import { useMeetingWorkspaces } from "../useMeetingWorkspaces";
import { usePastMeetings, type PastWorkspace } from "../usePastMeetings";

/** How often a meeting recorded in another tab is asked after: this browser answers, not the server. */
const ASK_MS = 3_000;
/** A meeting begun a moment ago has to be in the list it is looked for in. */
const FRESH_MS = 5_000;
/** How long an answer may take before the page says what it knows. One that comes later still opens the note. */
const ANSWERS_BY_MS = 10_000;
/** The other tab lets go at End, before the last words are in and the note is written. */
const AGAIN_MS = 10_000;
const WRITTEN_BY_MS = 120_000;

type Place = { workspace: string; path: string };
/** What the meeting's page is told. Spelled here, so that this file needs nothing of the app. */
type Elsewhere = { readonly kind: "looking" } | { readonly kind: "tab"; readonly note: Place | null } | { readonly kind: "unknown" };
const LOOKING: Elsewhere = { kind: "looking" };
const UNKNOWN: Elsewhere = { kind: "unknown" };

/**
 * A meeting whose page was opened where its recording isn't: a second tab, another device, or after this one let it go
 * (Dev2, Dec 31: "That meeting is not on this device", while it was being recorded in the tab beside it). Its note is
 * opened in the page's place, unless another tab here is still recording it, which the page says instead.
 *
 * `missing` once this device has said it has no such meeting. The second answer is what reads the list, for the page to
 * draw: only then is the server asked.
 */
export function useElsewhere(id: string, missing: boolean, toNote: (note: Place) => void): [Elsewhere, ReactElement | null] {
  const asks = missing && isMeetingId(id);
  const [inTab, setInTab] = useState<boolean | null>(null);
  /** The other tab has just ended it. */
  const [ended, setEnded] = useState(false);
  const [note, setNote] = useState<Place | null | undefined>(undefined);
  const [turn, setTurn] = useState(0);
  const [late, setLate] = useState(false);

  useEffect(() => {
    if (!asks) return undefined;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async (was: boolean) => {
      // Asked without naming it: a browser that can't say would answer with whatever was named.
      const held = await recordings.tabs.elsewhere().then((ids) => ids.has(id), () => false);
      if (!alive) return;
      if (was && !held) {
        const left = await leftBehind(id);
        if (!alive) return;
        // What was found while it recorded may have been moved since, or be on its way to the trash.
        setNote(left === "discarded" ? null : undefined);
        if (left === "discarded") setLate(true);
        if (left === "ended") setEnded(true);
        setTurn((now) => now + 1);
      }
      setInTab(held);
      if (held) timer = setTimeout(() => void ask(true), ASK_MS);
    };
    void ask(false);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [asks, id]);

  const found = note != null;
  useEffect(() => {
    if (!asks || inTab !== false || found) return undefined;
    const end = setTimeout(() => setLate(true), ended ? WRITTEN_BY_MS : ANSWERS_BY_MS);
    return () => clearTimeout(end);
  }, [asks, inTab, found, ended]);
  const again = ended && !found && !late;
  useEffect(() => {
    if (!again) return undefined;
    setTurn((now) => now + 1);
    const timer = setInterval(() => setTurn((now) => now + 1), AGAIN_MS);
    return () => clearInterval(timer);
  }, [again]);

  const go = useRef(toNote);
  go.current = toNote;
  const ready = asks && inTab === false && note != null ? note : null;
  useEffect(() => {
    if (ready !== null) go.current(ready);
  }, [ready]);

  // The homepage's visitor has no workspace to look in.
  const reads = asks && inTab !== null && currentAccount() !== null;
  const looks = reads && !found && !(late && note === null) ? <Look key={turn} id={id} onFound={setNote} /> : null;
  if (!asks) return [UNKNOWN, null];
  if (inTab === null) return [LOOKING, null];
  if (inTab) return [{ kind: "tab", note: note ?? null }, looks];
  return [reads && (found || (!late && (ended || note === undefined))) ? LOOKING : UNKNOWN, looks];
}

/** What the tab that recorded it left in this browser: a meeting that ended, one being discarded, or nothing to tell by. */
async function leftBehind(id: string): Promise<"ended" | "discarded" | "unknown"> {
  try {
    const store = openStore();
    const key = meetingKeys(await store.keys()).find((each) => parseMeetingKey(each)?.meetingId === id);
    const raw = key === undefined ? null : await store.get(key);
    if (raw === null) return "unknown";
    return (JSON.parse(raw) as { discarding?: unknown }).discarding === true ? "discarded" : "ended";
  } catch {
    return "unknown";
  }
}

function Look({ id, onFound }: { id: string; onFound: (note: Place | null) => void }): ReactElement | null {
  const places = useMeetingWorkspaces();
  // The other workspaces are asked only once it is in neither of the two it nearly always is.
  const [there, setThere] = useState(false);
  const first = useCallback((note: Place | null) => (note === null ? setThere(true) : onFound(note)), [onFound]);
  if (places === null) return null;
  return there && places.others.length > 0
    ? <Read key="others" id={id} from={places.others} onFound={onFound} />
    : <Read key="first" id={id} from={places.from} onFound={places.others.length > 0 ? first : onFound} />;
}

function Read({ id, from, onFound }: { id: string; from: readonly PastWorkspace[]; onFound: (note: Place | null) => void }): null {
  const notes = usePastMeetings(from, FRESH_MS);
  useEffect(() => {
    if (notes !== null) onFound(placeOf(notes, id));
  }, [notes, id, onFound]);
  return null;
}

/** The note of a meeting, by what the note itself says: it may have been renamed or moved. */
export function placeOf(notes: readonly PastMeeting[], id: string): Place | null {
  const note = notes.find((each) => each.meetingId === id);
  return note === undefined ? null : { workspace: note.slug, path: note.path };
}
