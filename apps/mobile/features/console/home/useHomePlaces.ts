import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConvex, useQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { currentEpoch } from "../../offline/epoch";
import { parentPath } from "../files/paths";
import { EMPTY_QUERY_SPEC } from "../querySpec";
import type { VisibilityTier } from "../visibility";
import type { HomeOpened, HomePin, HomeRecent } from "./homeModel";
import { keepPlaces, keptPlaces, type KeptPlaces } from "./keptPlaces";
import { drivenByAutomation, personIsTyping, watchPersonInput } from "./personInput";

const NO_PINS: readonly HomePin[] = [];
const NO_OPENS: readonly HomeOpened[] = [];
const NO_RECENTS: readonly HomeRecent[] = [];
/** A note kept open and typed in counts again at most this often. */
export const RECENT_EDIT_EVERY_MS = 60_000;

export interface HomePlaces {
  pins: readonly HomePin[];
  opened: readonly HomeOpened[];
  /** The notes this person opened or edited last, newest first. */
  recents: readonly HomeRecent[];
  /** Whether `pins` and `recents` are this person's own yet, from the server or this device. Until then an empty one says nothing. */
  settled: boolean;
  /** They are the ones this device kept, and the server has not answered yet. */
  checking: boolean;
  /** Nothing to do now the places are subscribed; Home still calls it each time it is shown. */
  refresh: () => void;
  /** `null` where there is no account to pin to: a visitor, or no workspace. */
  togglePin: ((path: string, kind: "note" | "folder") => void) | null;
  /**
   * Pin (`on`) or unpin one path, whatever it is now. What several rows and
   * an Undo need (board 16): a toggle closes over the pins of the render it
   * came from, so a second one before the next render flips the wrong way.
   */
  setPin: ((path: string, kind: "note" | "folder", on: boolean) => void) | null;
}

/**
 * The signed-in person's own pins, most-opened folders and recent notes in one workspace,
 * saved on their account (`functions/places.ts`) so every device shows the
 * same Home. `enabled` is false for a visitor on the homepage and for a
 * workspace the console has no role in; nothing is asked for then.
 *
 * Held open as subscriptions (phase 2 of the tree's move into Convex): a pin
 * made on the phone, or a recent opened in another tab, reaches every Home
 * that is showing at once. A pin or unpin made here is drawn at once too, and
 * that local answer stands until the server's next answer arrives.
 *
 * With a `tier`, the last answers are kept on the device and drawn until the
 * server's arrive (`keptPlaces.ts`).
 */
export function useHomePlaces(workspaceId: string | null | undefined, enabled: boolean, tier: VisibilityTier = "unknown"): HomePlaces {
  const convex = useConvex();
  const ws = enabled && workspaceId != null ? (workspaceId as Id<"workspaces">) : null;
  const spec = useMemo(
    () =>
      ws === null
        ? EMPTY_QUERY_SPEC
        : {
            pins: { query: api.functions.places.listPins, args: { workspaceId: ws } },
            opened: { query: api.functions.places.mostOpened, args: { workspaceId: ws } },
            recents: { query: api.functions.places.recentNotes, args: { workspaceId: ws } },
          },
    [ws],
  );
  const live = useQueries(spec) as Record<string, unknown>;
  // An error (a membership just taken away) draws as nothing, as a missing answer does.
  const answer = <T,>(value: unknown): T | undefined => (value === undefined || value instanceof Error ? undefined : (value as T));
  const livePins = answer<readonly HomePin[]>(live.pins);
  const liveOpened = answer<readonly HomeOpened[]>(live.opened);
  const liveRecents = answer<readonly HomeRecent[]>(live.recents);
  // The session this workspace was opened in: signed out, an answer still arriving is not kept.
  const asked = useMemo(() => ({ ws, tier, epoch: currentEpoch() }), [ws, tier]);
  const [kept, setKept] = useState<{ ws: string; tier: VisibilityTier; places: KeptPlaces } | null>(null);
  useEffect(() => {
    if (ws === null || tier === "unknown") return;
    let gone = false;
    void keptPlaces(tier, ws).then((places) => {
      if (!gone && places !== null) setKept({ ws, tier, places });
    });
    return () => {
      gone = true;
    };
  }, [ws, tier]);
  useEffect(() => {
    if (ws !== null && tier !== "unknown" && livePins !== undefined && liveRecents !== undefined) keepPlaces(asked.epoch, tier, ws, { pins: livePins, recents: liveRecents });
  }, [asked, ws, tier, livePins, liveRecents]);
  const held = kept !== null && kept.ws === ws && kept.tier === tier ? kept.places : null;
  // A refused question draws nothing, whatever was kept: only one still waiting is answered from here.
  const pinsHeld = live.pins === undefined ? held?.pins : undefined;
  const recentsHeld = live.recents === undefined ? held?.recents : undefined;
  // This person's own pin changes, drawn before the server has answered them.
  const [local, setLocal] = useState<{ ws: string | null; from: unknown; pins: readonly HomePin[] } | null>(null);
  const serverPins = ws === null ? NO_PINS : (livePins ?? pinsHeld ?? NO_PINS);
  const pins = local !== null && local.ws === ws && local.from === livePins ? local.pins : serverPins;
  const pinsRef = useRef(pins);
  pinsRef.current = pins;

  const setPin = useCallback(
    (path: string, kind: "note" | "folder", on: boolean) => {
      if (ws === null) return;
      const without = pinsRef.current.filter((row) => row.path !== path);
      const next = on ? [...without, { path, kind }] : without;
      pinsRef.current = next;
      setLocal({ ws, from: livePins, pins: next });
      void (async () => {
        try {
          if (on) await convex.mutation(api.functions.places.pin, { workspaceId: ws, path, kind });
          else await convex.mutation(api.functions.places.unpin, { workspaceId: ws, path });
        } catch {
          // Refused (the ceiling, a lost membership): the server's answer puts Home back.
          setLocal(null);
        }
      })();
    },
    [convex, ws, livePins],
  );
  const togglePin = useCallback(
    (path: string, kind: "note" | "folder") => setPin(path, kind, !pinsRef.current.some((row) => row.path === path)),
    [setPin],
  );

  // Subscribed, so there is nothing to ask again; kept so Home's call stays harmless.
  const refresh = useCallback(() => {}, []);

  return {
    pins,
    opened: ws === null ? NO_OPENS : (liveOpened ?? NO_OPENS),
    recents: ws === null ? NO_RECENTS : (liveRecents ?? recentsHeld ?? NO_RECENTS),
    checking: held !== null && (live.pins === undefined || live.recents === undefined),
    settled: ws === null || held !== null || (live.pins !== undefined && live.recents !== undefined),
    refresh,
    togglePin: ws === null ? null : togglePin,
    setPin: ws === null ? null : setPin,
  };
}

/**
 * This person's Recent on its own, for ⌘K's untyped search: the same list
 * phone Home draws, so every device and tab agrees (owner, 2026-10-17).
 * `null` while not asked for or not answered: the palette then falls back to
 * where this tab has been.
 */
export function useAccountRecents(workspaceId: string | null | undefined, enabled: boolean): readonly HomeRecent[] | null {
  const ws = enabled && workspaceId != null ? (workspaceId as Id<"workspaces">) : null;
  const spec = useMemo(
    () => (ws === null ? EMPTY_QUERY_SPEC : { recents: { query: api.functions.places.recentNotes, args: { workspaceId: ws } } }),
    [ws],
  );
  const answer = (useQueries(spec) as Record<string, unknown>).recents;
  // Not asked, not answered yet, or refused: the palette falls back to this tab's own history.
  return answer === undefined || answer instanceof Error ? null : (answer as readonly HomeRecent[]);
}

/**
 * Count one open of the folder on screen — or of the folder a note is in —
 * for You open most. Once per arrival: staying on a page, or a redraw of it,
 * is not another open.
 */
export function useRecordOpen(
  workspaceId: string | null | undefined,
  enabled: boolean,
  opened: { path: string; kind: "file" | "folder" } | null,
): void {
  const convex = useConvex();
  const last = useRef<string | null>(null);
  const folder = opened === null ? null : opened.kind === "folder" ? opened.path : parentPath(opened.path);
  useEffect(() => {
    // Nothing to count yet (still settling, a visitor): wait, without spending the arrival.
    if (!enabled) return;
    const key = workspaceId == null || folder === null ? null : `${workspaceId}\u001f${folder}`;
    if (key === last.current) return;
    last.current = key;
    // The workspace's own page is Home itself, not a folder somebody opens.
    if (workspaceId == null || folder === null || folder === "") return;
    // A page run by automation is not the person opening anything (`personInput.ts`).
    if (drivenByAutomation()) return;
    void (async () => {
      try {
        await convex.mutation(api.functions.places.recordOpen, {
          workspaceId: workspaceId as Id<"workspaces">,
          path: folder,
        });
      } catch {
        // A count is a convenience; an open that was not counted changes nothing on screen.
      }
    })();
  }, [convex, enabled, workspaceId, folder]);
}

/**
 * Put the open note at the top of this person's Recent: when they open it,
 * and again while they type in it (at most once a minute). Every layout
 * counts, so a note written on a laptop is in Recent on the phone. Somebody
 * else changing a note never moves it here — that is the whole point of
 * Recent (owner, 2026-10-05: "the notes that I've personally recently
 * opened/edited"; 2026-10-17: "what I physically did, not like one of my
 * agents"). So a changed draft counts only when the person is typing
 * (`personInput.ts`): an agent's edit merged into the open note changes the
 * draft too. A page run by automation records nothing.
 */
export function useRecordRecent(
  workspaceId: string | null | undefined,
  enabled: boolean,
  notePath: string | null,
  /** The unsaved text while they type, `null` when nothing is unsaved: each change may count. */
  typed: string | null,
): void {
  const convex = useConvex();
  const last = useRef<{ key: string; at: number; kind: "opened" | "edited" } | null>(null);
  useEffect(() => {
    watchPersonInput();
  }, []);
  useEffect(() => {
    if (!enabled || workspaceId == null || notePath === null) return;
    if (drivenByAutomation()) return;
    const key = `${workspaceId}\u001f${notePath}`;
    const now = Date.now();
    const previous = last.current;
    const arriving = previous === null || previous.key !== key;
    /*
      Arriving counts at once. Staying counts only for their own typing: the
      first keystroke turns "opened" into "edited", then once a minute more.
    */
    if (!arriving) {
      if (typed === null || !personIsTyping(now)) return;
      if (previous.kind === "edited" && now - previous.at < RECENT_EDIT_EVERY_MS) return;
    }
    const kind = arriving ? "opened" : "edited";
    last.current = { key, at: now, kind };
    void (async () => {
      try {
        await convex.mutation(api.functions.places.recordRecent, {
          workspaceId: workspaceId as Id<"workspaces">,
          path: notePath,
          kind,
        });
      } catch {
        // Recent is a convenience; a note that was not recorded changes nothing on screen.
      }
    })();
  }, [convex, enabled, workspaceId, notePath, typed]);
}
