/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { EditorControls } from "../features/console/files/LiveEditor";
import type { DictationEngine, DictationHandlers } from "../features/voice/engine";
import { VoiceButton, type VoicePage } from "../features/voice/VoiceButton";
import { useVoiceHost, VoiceHostProvider } from "../features/voice/VoiceHost";
import {
  DICTATE_TITLE,
  DICTATION_SENTENCE,
  MEETING_TITLE,
} from "../features/voice/VoiceSheet";
import { meetings } from "../features/meetings/controller";
import { setBottomChromeHeight } from "../features/app/bottomChrome";
import { TOAST_MS } from "../features/design/components/Toast";
import { ACCESSORY_HEIGHT } from "../features/console/files/accessory";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Pressing the microphone, and what happens before the microphone opens.
 *
 * The property this file exists for is the one `meetingsFlow.test.ts` holds for
 * meetings, with one difference that makes it matter more rather than less.
 * For a meeting, the sheet is where the sentence about the audio lives. For
 * dictation the sheet is **also the only place anybody is told who can read the
 * note they are about to speak into** — there is no destination picker to
 * disclose it on afterwards, because the destination is the caret. A press that
 * opened the microphone directly would not move that disclosure; it would
 * delete it.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named test observed failing, reverted.
 *
 *  1. `ask` calls `start()` as well as opening the sheet.
 *     → `pressing the button opens no microphone` fails.
 *  2. The sheet renders the audience line only for shared contexts, leaving
 *     personal notes with nothing.
 *     → `a note in your own context still says who can hear it` fails. A row
 *     that is silent for the common case teaches people the line means
 *     "warning" and not "audience", so the one time it appears it is read as
 *     an error and dismissed.
 *  2a. `noteVisibility` ignored, so the line is computed from `kind` alone.
 *     → `a shared note in your own context is not called only yours` fails,
 *     and so do three cases in `voiceAudience.test.ts`. This is the shape the
 *     row above is about pointed at the other field: a personal workspace
 *     takes members, so "Only you." over a `team` note in one is false in the
 *     one sentence somebody reads before speaking into it.
 *  3. `DICTATION_SENTENCE` emptied out of the sheet.
 *     → `the sheet says what happens to what you say` fails.
 *  3a. The dock given a fixed `bottom` instead of `floatingStackBottom`.
 *     → `the dock clears whatever is already floating at this edge` fails.
 *     This is what WebKit CI caught, and it caught it in `encryption.spec.ts`
 *     rather than in any test of this feature: a floating control is every
 *     other control's problem.
 *  4. The `meetingRunning` yield removed.
 *     → `a running meeting takes the corner, and the microphone with it` fails
 *     — two floating controls at one edge, which `FloatingRecordingPill` argues at
 *     length cannot be arbitrated by `zIndex`.
 *  5. The unmount cleanup dropped from `useDictation`.
 *     → `navigating away closes the microphone` fails. This is the one nobody
 *     would ever see: a tab left listening after the page moved on.
 *  6. `useDictation`'s note-change effect dropped.
 *     → `opening another note stops dictation rather than typing into it`
 *     fails.
 *  7. The note-change effect dispatches `discard` rather than `cancel`.
 *     → `opening another note keeps the sentences already dictated into this
 *     one` fails. This is what the self-review pass found: the two reads the
 *     same in the app today only because the document replacement invalidates
 *     the run before the effect runs.
 *  8. The failure dock never lifts, or lifts on a phone too.
 *     → `on the console, the failure card sits above the + rather than under
 *     it`, or `on a phone the card does not lift, because the + is in the
 *     bottom row`, fails.
 *  9. The card's timer or its press handler emptied.
 *     → `the failure card goes away on the toast's clock, and at once when
 *     pressed` fails.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

function render(element: ReactElement): void {
  act(() => {
    root!.render(element);
  });
}

/*
  `document`, not the host element: `Modal` renders through a portal on
  react-native-web, so the sheet is a sibling of the mount point rather than a
  child of it. A query scoped to the host finds the button and never the sheet,
  which is the half of this feature worth asserting.
*/
function findByTestId(id: string): HTMLElement | null {
  return document.querySelector(`[data-testid="${id}"]`);
}

function press(id: string): void {
  const node = findByTestId(id);
  if (node === null) throw new Error(`no element with testID ${id}`);
  act(() => {
    node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

/** The dock's distance from the bottom of the region, as laid out. */
function dockBottom(): number {
  const dock = findByTestId("voice-button")!.parentElement as HTMLElement;
  return Number.parseFloat(dock.style.bottom || "0");
}

function text(): string {
  return document.body.textContent ?? "";
}

/** A dictation engine that records what it was asked to do. */
function fakeEngine(over: Partial<DictationEngine> = {}) {
  const calls: string[] = [];
  let sink: DictationHandlers | null = null;
  const engine: DictationEngine = {
    available: true,
    unavailable: "",
    open: (handlers) => {
      calls.push("open");
      sink = handlers;
    },
    finalize: () => calls.push("finalize"),
    abandon: () => calls.push("abandon"),
    ...over,
  };
  return {
    engine,
    calls,
    say: (text: string, settled: boolean) =>
      act(() => {
        if (settled) sink?.final(text);
        else sink?.interim(text);
      }),
  };
}

function fakeControls() {
  const dictated: string[] = [];
  const ghosts: string[] = [];
  let discarded = 0;
  const controls = {
    wrap: () => {},
    toggleLinePrefix: () => {},
    lineStyle: () => {},
    titleHint: () => {},
    itemHint: () => {},
    insertLink: () => {},
    applyLink: () => {},
    cancelLink: () => {},
    undo: () => {},
    redo: () => {},
    blur: () => {},
    editLink: () => {},
    unlink: () => {},
    dictate: (t: string) => dictated.push(t),
    showInterim: (t: string) => ghosts.push(t),
    discardDictation: () => {
      discarded += 1;
      return true;
    },
  } satisfies EditorControls;
  return {
    get: () => controls as EditorControls,
    dictated,
    ghosts,
    get discarded() {
      return discarded;
    },
  };
}

const OWN: VoicePage = {
  context: { slug: "nora", kind: "personal", role: "owner" },
  notePath: "1-projects/weekly-sync.md",
  writable: true,
  // The note's own answer, which is what "only you" was always describing.
  // The workspace being personal never established it: a personal workspace
  // takes members, and a `team` note inside one is read by all of them.
  noteVisibility: "private",
};

const SHARED: VoicePage = {
  context: { slug: "supa", kind: "shared", role: "editor" },
  notePath: "2-areas/apps/context/runbook.md",
  writable: true,
};

function button(props: Partial<Parameters<typeof VoiceButton>[0]> = {}): ReactElement {
  return createElement(VoiceButton, {
    page: OWN,
    controls: () => null,
    compact: false,
    onRecordMeeting: () => {},
    ...props,
  });
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  jest.restoreAllMocks();
});

describe("the press", () => {
  test("pressing the button opens no microphone", () => {
    const fake = fakeEngine();
    render(button({ engine: fake.engine }));
    press("voice-button");
    expect(fake.calls).toEqual([]);
    expect(findByTestId("voice-sheet")).not.toBeNull();
  });

  test("the sheet says what happens to what you say", () => {
    render(button({ engine: fakeEngine().engine }));
    press("voice-button");
    expect(text()).toContain(DICTATION_SENTENCE);
  });

  test("the sheet offers both answers and neither is preselected into happening", () => {
    const fake = fakeEngine();
    render(button({ engine: fake.engine }));
    press("voice-button");
    expect(text()).toContain(DICTATE_TITLE);
    expect(text()).toContain(MEETING_TITLE);
    expect(fake.calls).toEqual([]);
  });

  test("a note in your own context still says who can hear it", () => {
    render(button({ engine: fakeEngine().engine }));
    press("voice-button");
    expect(findByTestId("voice-sheet-audience")?.textContent).toBe("Only you.");
  });

  test("a shared note in your own context is not called only yours", () => {
    render(button({ page: { ...OWN, noteVisibility: "team" }, engine: fakeEngine().engine }));
    press("voice-button");
    const line = findByTestId("voice-sheet-audience")?.textContent ?? "";
    expect(line).not.toBe("Only you.");
    expect(line).toContain("1-projects/weekly-sync.md");
  });

  test("a note in somebody else's context names them before the microphone opens", () => {
    render(button({ page: SHARED, engine: fakeEngine().engine }));
    press("voice-button");
    expect(findByTestId("voice-sheet-audience")?.textContent).toContain("@supa");
    expect(findByTestId("voice-sheet-audience")?.textContent).toContain(
      "2-areas/apps/context/runbook.md",
    );
  });

  test("a folder on screen is told to open a note", () => {
    render(button({ page: { ...OWN, notePath: null }, engine: fakeEngine().engine }));
    press("voice-button");
    expect(findByTestId("voice-sheet-refusal")).not.toBeNull();
    expect(findByTestId("voice-sheet-audience")).toBeNull();
  });

  test("the meeting row hands off rather than recording", () => {
    let handed = 0;
    const fake = fakeEngine();
    render(button({ engine: fake.engine, onRecordMeeting: () => (handed += 1) }));
    press("voice-button");
    press("voice-sheet-meeting");
    expect(handed).toBe(1);
    expect(fake.calls).toEqual([]);
  });
});

describe("dictating", () => {
  test("choosing dictate is what opens the microphone", () => {
    const fake = fakeEngine();
    render(button({ engine: fake.engine }));
    press("voice-button");
    press("voice-sheet-dictate");
    expect(fake.calls).toEqual(["open"]);
    expect(findByTestId("voice-capsule")).not.toBeNull();
    expect(findByTestId("voice-sheet")).toBeNull();
  });

  test("a guess is drawn and never dictated; a settled phrase is dictated", () => {
    const fake = fakeEngine();
    const controls = fakeControls();
    render(button({ engine: fake.engine, controls: controls.get }));
    press("voice-button");
    press("voice-sheet-dictate");
    fake.say("the handover is", false);
    fake.say("the handover is the", false);
    expect(controls.dictated).toEqual([]);
    expect(controls.ghosts).toEqual(["the handover is", "the handover is the"]);
    fake.say("The handover is the blocker.", true);
    expect(controls.dictated).toEqual(["The handover is the blocker."]);
  });

  test("Stop settles what is pending rather than throwing it away", () => {
    const fake = fakeEngine();
    render(button({ engine: fake.engine }));
    press("voice-button");
    press("voice-sheet-dictate");
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    findByTestId("voice-stop")!.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    press("voice-stop");
    expect(fake.calls).toEqual(["open", "finalize"]);
  });

  test("Discard settles nothing and takes the run back out of the note", () => {
    const fake = fakeEngine();
    const controls = fakeControls();
    render(button({ engine: fake.engine, controls: controls.get }));
    press("voice-button");
    press("voice-sheet-dictate");
    fake.say("One sentence that landed.", true);
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    findByTestId("voice-discard")!.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    press("voice-discard");
    expect(fake.calls).toEqual(["open", "abandon"]);
    expect(controls.discarded).toBe(1);
  });

  test("the capsule shows a clock, and it starts at zero", () => {
    const fake = fakeEngine();
    render(button({ engine: fake.engine, now: () => 1_000_000 }));
    press("voice-button");
    press("voice-sheet-dictate");
    expect(findByTestId("voice-elapsed")?.textContent).toBe("0:00");
  });

  test("a refused microphone says the note was left alone", () => {
    const fake = fakeEngine({
      open: (handlers) => handlers.error("denied"),
    });
    render(button({ engine: fake.engine }));
    press("voice-button");
    press("voice-sheet-dictate");
    expect(findByTestId("voice-failure")?.textContent).toContain("as you left it");
    expect(findByTestId("voice-capsule")).toBeNull();
  });

  test("a browser with no engine says so instead of offering a dead row", () => {
    const fake = fakeEngine({ available: false, unavailable: "This browser has no engine." });
    render(button({ engine: fake.engine }));
    press("voice-button");
    expect(findByTestId("voice-sheet-refusal")?.textContent).toBe("This browser has no engine.");
    press("voice-sheet-dictate");
    expect(fake.calls).toEqual([]);
  });
});

describe("what else is going on", () => {
  test("navigating away closes the microphone", () => {
    const fake = fakeEngine();
    render(button({ engine: fake.engine }));
    press("voice-button");
    press("voice-sheet-dictate");
    act(() => root!.unmount());
    expect(fake.calls).toEqual(["open", "abandon"]);
  });

  test("opening another note stops dictation rather than typing into it", () => {
    const fake = fakeEngine();
    const controls = fakeControls();
    render(button({ engine: fake.engine, controls: controls.get }));
    press("voice-button");
    press("voice-sheet-dictate");
    render(
      button({
        engine: fake.engine,
        controls: controls.get,
        page: { ...OWN, notePath: "1-projects/something-else.md" },
      }),
    );
    expect(fake.calls).toEqual(["open", "abandon"]);
    expect(findByTestId("voice-capsule")).toBeNull();
  });

  test("opening another note keeps the sentences already dictated into this one", () => {
    const fake = fakeEngine();
    const controls = fakeControls();
    render(button({ engine: fake.engine, controls: controls.get }));
    press("voice-button");
    press("voice-sheet-dictate");
    fake.say("Three sentences that landed.", true);

    render(
      button({
        engine: fake.engine,
        controls: controls.get,
        page: { ...OWN, notePath: "1-projects/something-else.md" },
      }),
    );

    /*
      The finding this test was written for. Navigating away used to `discard`,
      which takes the run back out — deleting writing somebody had dictated and
      meant, because they clicked a different note. It works out either way in
      the app today, because replacing the document invalidates the run first,
      but the intent was wrong and the ordering it relied on is not one this
      component controls.
    */
    expect(controls.discarded).toBe(0);
    expect(controls.dictated).toEqual(["Three sentences that landed."]);
    expect(fake.calls).toEqual(["open", "abandon"]);
  });

  test("the dock clears whatever is already floating at this edge", () => {
    /*
      The regression WebKit CI found, as an assertion rather than a screenshot.

      This is `position: absolute` at the bottom-right of the note region, so a
      fixed offset puts it over whatever else is anchored there — a phone's
      console toolbar, and (before the fix that goes with this) a locked note's
      own Save button, whose presses it swallowed for the whole of
      `encryption.spec.ts`. `floatingStackBottom` is the same function
      `FloatingRecordingPill` stacks with, so two floating controls at one edge cannot
      disagree about where the edge is.
    */
    setBottomChromeHeight(0);
    render(button({ engine: fakeEngine().engine }));
    const bare = dockBottom();

    act(() => setBottomChromeHeight(66));
    expect(dockBottom()).toBeGreaterThan(bare + 66 - 1);

    act(() => setBottomChromeHeight(0));
  });

  test("a surface that provides no voice host draws no microphone", () => {
    /*
      The landing page's demo console, the visual fixture and any future
      embedder all render `BrowsePane` without a `VoiceHostProvider`. The
      landing page is a public marketing surface with no workspace behind it,
      and a microphone on it would be a control that cannot work and a
      permission prompt nobody asked for. `useVoiceHost` answering `null` is
      what keeps it off them, so that is what is asserted rather than the
      absence being left to whoever next edits `NoteEditor`.
    */
    let seen: unknown = "not read";
    function Probe() {
      seen = useVoiceHost();
      return null;
    }
    render(createElement(Probe));
    expect(seen).toBeNull();

    // And with one, the same hook hands it straight back.
    const host = { page: OWN, onRecordMeeting: () => {} };
    render(
      createElement(VoiceHostProvider, {
        value: host,
        children: createElement(Probe),
      }),
    );
    expect(seen).toBe(host);
  });

  test("the button announces itself as the disclosure control it is", () => {
    render(button({ engine: fakeEngine().engine }));
    const node = findByTestId("voice-button")!;
    expect(node.getAttribute("aria-label")).toBe("Voice capture");
    expect(node.getAttribute("aria-haspopup")).toBe("menu");
    expect(node.getAttribute("aria-expanded")).toBe("false");
    press("voice-button");
    expect(findByTestId("voice-button")!.getAttribute("aria-expanded")).toBe("true");
  });

  test("a running meeting takes the corner, and the microphone with it", () => {
    const fake = fakeEngine();
    const live = {
      session: { id: "mt_fake", state: "recording" },
    } as unknown as ReturnType<typeof meetings.getSnapshot>["live"];
    jest
      .spyOn(meetings, "getSnapshot")
      .mockReturnValue({ ...meetings.getSnapshot(), live });
    render(button({ engine: fake.engine }));
    expect(findByTestId("voice-button")).toBeNull();
    expect(findByTestId("voice-capsule")).toBeNull();
  });
});

describe("when something else on the glass already carries the microphone", () => {
  /*
    The complaint, in four words: "why are there 2 microphones?" A phone with a
    note open drew this floating control **and** the seventh key on the bottom
    row, 24pt apart, both wearing `mic`. One machine, one microphone, two
    buttons for it — and the two did different things, which is worse than
    either: the key raised the meeting's destination sheet and this one raised a
    sheet offering a choice between dictation and that same destination sheet.

    `ConsoleBottomBar`'s key is the one that stays. That is not a fresh
    preference: `docs/decisions/meetings.md` records that a phone "can reach its
    meetings from the key it records with", and the only route to a *finished*
    meeting on the density that records them hangs off the sheet that key
    raises. Removing it to keep a floating button would reverse a decision that
    was made because somebody lost a recording.

    So this one stands down while that one is on the glass, and comes back the
    moment it is not — which is exactly when a phone is being typed into, the
    keyboard accessory bar having taken the toolbar away. See `NoteEditor` for
    the wiring and `oneMicrophone.test.ts` for the two states as the product
    assembles them.
  */
  test("the floating microphone is not drawn, and neither is its sheet", () => {
    const fake = fakeEngine();
    render(button({ engine: fake.engine, microphoneElsewhere: true }));
    expect(findByTestId("voice-button")).toBeNull();
    expect(findByTestId("voice-sheet")).toBeNull();
    expect(fake.calls).toEqual([]);
  });

  test("a dictation already running keeps the control that stops it", () => {
    /*
      The capsule is not a second microphone — it is the only way to stop the
      one that is open, and `discard` is the only way to take back what it
      typed. Standing *that* down because the toolbar came back would strand a
      live run, which is the failure `useDictation`'s unmount cleanup exists to
      prevent one layer down.
    */
    const fake = fakeEngine();
    render(button({ engine: fake.engine }));
    press("voice-button");
    press("voice-sheet-dictate");

    render(button({ engine: fake.engine, microphoneElsewhere: true }));
    expect(findByTestId("voice-capsule")).not.toBeNull();
    expect(findByTestId("voice-stop")).not.toBeNull();
    expect(fake.calls).toEqual(["open"]);
  });

  test("a failure still says what happened to the note", () => {
    // Same argument as the capsule: this is a sentence about a microphone that
    // was already opened, not an offer to open one.
    const fake = fakeEngine({ open: (handlers) => handlers.error("denied") });
    render(button({ engine: fake.engine }));
    press("voice-button");
    press("voice-sheet-dictate");

    render(button({ engine: fake.engine, microphoneElsewhere: true }));
    expect(findByTestId("voice-failure")?.textContent).toContain("as you left it");
    expect(findByTestId("voice-button")).toBeNull();
  });

  /** The failure card's dock, measured the way `dockBottom` measures ours. */
  function failureBottom(): number {
    const dock = findByTestId("voice-failure")!.parentElement as HTMLElement;
    return Number.parseFloat(dock.style.bottom || "0");
  }

  test("on the console, the failure card sits above the + rather than under it", () => {
    /*
      The defect in the owner's screenshot: the console's `+` floats in this
      corner at the dock's own height, so the card drawn at the dock's bottom
      had the `+` over the end of its sentence. Started from the note's menu,
      as the console starts it.
    */
    setBottomChromeHeight(0);
    const refused = () => fakeEngine({ open: (handlers) => handlers.error("denied") }).engine;

    render(button({ engine: refused(), startDictation: 1 }));
    const besideOurOwnButton = failureBottom();
    act(() => root?.unmount());
    root = createRoot(host!);

    render(button({ engine: refused(), microphoneElsewhere: true, startDictation: 1 }));
    expect(findByTestId("voice-button")).toBeNull();
    // The `+` is 56 tall and the dock's gap is 10: exactly where the card
    // would sit above a button of ours.
    expect(failureBottom()).toBe(besideOurOwnButton + 66);
  });

  test("on the console, Discard sits above the + while dictating, not under it", () => {
    setBottomChromeHeight(0);
    const bottomOf = () => Number.parseFloat((findByTestId("voice-capsule")!.parentElement as HTMLElement).style.bottom || "0");
    render(button({ engine: fakeEngine().engine, startDictation: 1 }));
    const alone = bottomOf();
    act(() => root?.unmount());
    root = createRoot(host!);
    render(button({ engine: fakeEngine().engine, microphoneElsewhere: true, startDictation: 1 }));
    expect(bottomOf()).toBe(alone + 66);
  });

  test("on a phone the card does not lift, because the + is in the bottom row", () => {
    setBottomChromeHeight(0);
    const refused = fakeEngine({ open: (handlers) => handlers.error("denied") }).engine;
    render(button({ engine: refused, compact: true, startDictation: 1 }));
    const unlifted = failureBottom();
    act(() => root?.unmount());
    root = createRoot(host!);
    render(button({ engine: refused, compact: true, microphoneElsewhere: true, startDictation: 1 }));
    expect(failureBottom()).toBe(unlifted);
  });

  test("with the phone's accessory bar up, the dock stands on the bar rather than under it", () => {
    setBottomChromeHeight(0);
    const refused = fakeEngine({ open: (handlers) => handlers.error("denied") }).engine;
    render(button({ engine: refused, compact: true, microphoneElsewhere: true, startDictation: 1 }));
    const barDown = failureBottom();
    act(() => root?.unmount());
    root = createRoot(host!);
    render(
      button({ engine: refused, compact: true, microphoneElsewhere: true, aboveAccessory: true, startDictation: 1 }),
    );
    expect(failureBottom()).toBeGreaterThan(barDown - 1);
    // Standing on the bar, the dock's own gap above its row.
    expect(failureBottom()).toBe(ACCESSORY_HEIGHT + 10);
  });

  test("the failure card goes away on the toast's clock, and at once when pressed", () => {
    jest.useFakeTimers();
    try {
      const refused = fakeEngine({ open: (handlers) => handlers.error("denied") }).engine;
      render(button({ engine: refused, microphoneElsewhere: true, startDictation: 1 }));
      expect(findByTestId("voice-failure")).not.toBeNull();
      act(() => jest.advanceTimersByTime(TOAST_MS - 1));
      expect(findByTestId("voice-failure")).not.toBeNull();
      act(() => jest.advanceTimersByTime(1));
      expect(findByTestId("voice-failure")).toBeNull();

      render(button({ engine: refused, microphoneElsewhere: true, startDictation: 2 }));
      expect(findByTestId("voice-failure")).not.toBeNull();
      press("voice-failure");
      expect(findByTestId("voice-failure")).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});
