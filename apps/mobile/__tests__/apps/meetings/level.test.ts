/**
 * @jest-environment jsdom
 */

import { describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { fakeDesktopBridge } from "@context/desktop-bridge/fake";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * THE LEVEL METER, AND THE THREE STATES IT HAS TO KEEP APART.
 *
 * The bar had never moved on any build, and it was not a cosmetic gap: it is
 * the **only** feedback that exists while a recording is happening — frames,
 * segments and the note all arrive after the meeting is over. The owner spent
 * an evening reasonably concluding his microphone was dead, because the one
 * control a person reads as *"it can hear me"* looked identical whether the
 * microphone was live, denied, or nothing was running at all.
 *
 * So what is asserted here is **distinguishability**, not animation. A person
 * has to be able to tell these apart:
 *
 *   1. nothing is listening — flat, and this is CORRECT rather than broken
 *   2. listening, and the room is quiet — flat too, and visibly not (1)
 *   3. listening, and it can hear you — moving with the voice
 *
 * (1) and (2) are both flat rows, which is why the check is that they differ in
 * *height and tone* rather than that either of them moves. A meter that has to
 * animate to say "I am on" is a meter that says nothing in a silent room, which
 * is the state somebody recording alone spends most of a meeting in.
 *
 * ## Sabotage record
 *
 * Each applied, run and reverted: a quiet room drawn as low as a dead input,
 * and a dead input drawn in a live one's colour, each fail the first; the
 * clamp dropped fails "a louder room"; no measure read as zero fails "NO METER";
 * `useAudioLevel` answering `0` for "no meter", its effect returning no
 * teardown, and `loudest` taking `mic` only each fail their own.
 */

/* eslint-disable @typescript-eslint/no-require-imports */
const { SoundMeter } =
  require("../../../../../packages/meetings/screens/SoundMeter") as typeof import("../../../../../packages/meetings/screens/SoundMeter");
const { meetingsApp } =
  require("../../../features/meetings/meetingsApp") as typeof import("../../../features/meetings/meetingsApp");
const { hearSound } =
  require("../../../features/meetings/screensHost") as typeof import("../../../features/meetings/screensHost");
const { METER_FLOOR_DB, loudest, meterLevel, publishRecorderLevel, useAudioLevel } =
  require("../../../features/recordings/level") as typeof import("../../../features/recordings/level");
/* eslint-enable @typescript-eslint/no-require-imports */

/** The bars, in points, from what actually reached the DOM. */
const barHeights = (host: HTMLElement) => bars(host).map((bar) => Number.parseFloat(bar.style.height));
const bars = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>("[data-testid='meter'] > *")];
type Level = import("../../../../../packages/meetings/screens/SoundMeter").SoundLevel | null;
const meter = (live: boolean, hear: (listener: (level: Level) => void) => () => void) => createElement(SoundMeter, { app: meetingsApp, hear, live, testID: "meter" });
/** What is drawn for a level: `undefined` before any arrives. */
function drawn(live: boolean, you?: number | null) {
  const view = mount(meter(live, (listener) => (you === undefined ? undefined : listener({ you, call: null }), () => {})));
  const now = { heights: barHeights(view.host), colour: bars(view.host)[0]!.style.backgroundColor };
  view.unmount();
  return now;
}

function mount(element: Parameters<ReturnType<typeof createRoot>["render"]>[0]) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(element));
  return {
    host,
    rerender: (next: typeof element) => act(() => root.render(next)),
    unmount: () => act(() => root.unmount()),
  };
}

describe("the meter's three states", () => {
  const flat = (heights: number[]) => new Set(heights).size === 1;

  test("nothing listening, listening-and-quiet, and listening-and-hearing are three different pictures", () => {
    const [off, quiet, speech] = [drawn(false), drawn(true, 0), drawn(true, 0.7)];
    expect([flat(off.heights), flat(quiet.heights), flat(speech.heights)]).toEqual([true, true, false]);
    // The two flat rows are the pair a person has to tell apart, and they do it twice over: taller, and another colour.
    expect(quiet.heights[0]).toBeGreaterThan(off.heights[0]! * 2);
    expect(quiet.colour).not.toBe(off.colour);
    expect(Math.max(...speech.heights)).toBeGreaterThan(quiet.heights[0]!);
  });

  test("a louder room is a taller bar, and one past full scale is not drawn off the end", () => {
    const tallest = (level: number) => Math.max(...drawn(true, level).heights);
    const rising = [0, 0.25, 0.5, 0.75, 1].map(tallest);
    expect(rising).toEqual([...new Set(rising)].sort((a, b) => a - b));
    expect([tallest(9), tallest(-4)]).toEqual([tallest(1), tallest(0)]);
  });

  test("NO METER AT ALL IS NOT SILENCE — the mark declines to claim one", () => {
    // A notes-only session, a shell older than the level channel, and the first moment of any recording.
    expect(flat(drawn(true, null).heights)).toBe(false);
    expect(drawn(true, null)).toEqual(drawn(true));
  });
});

describe("the wire carries two channels and the glass draws one", () => {
  test("the meter is the louder of the microphone and the loopback tap", () => {
    expect(loudest({ mic: 0.8, systemAudio: 0.1 })).toBeCloseTo(0.8);
    // The half that matters on a signed build: the far side of a call is
    // talking and you are not, and the meter must not read that as silence.
    expect(loudest({ mic: 0, systemAudio: 0.6 })).toBeCloseTo(0.6);
  });

  test("a reading that is not a number is silence, not a bar of unknown height", () => {
    expect(loudest({ mic: Number.NaN, systemAudio: Number.POSITIVE_INFINITY })).toBe(0);
    expect(loudest({ mic: 4, systemAudio: -2 })).toBe(1);
  });
});

describe("the level reaches the leaf and nothing above it", () => {
  /** A component that reports what the hook answered, without a renderer tree. */
  function Probe({ live, bridgeOf }: { live: boolean; bridgeOf: () => never }) {
    const level = useAudioLevel(live, bridgeOf as never);
    return createElement("span", { "data-testid": "level" }, String(level));
  }

  const read = (host: HTMLElement) =>
    host.querySelector("[data-testid='level']")?.textContent ?? "";

  test("A LEVEL THE SHELL PUSHES BECOMES THE HEIGHT OF THE BAR", () => {
    const shell = fakeDesktopBridge({ capabilities: { mic: true } });
    const view = mount(meter(true, hearSound));

    // Nothing has been said yet, so the mark says "recording" and declines to
    // claim anything about loudness — the silhouette, not a flat row.
    expect(new Set(barHeights(view.host)).size).toBeGreaterThan(1);

    // The bridge is the real one from the package's fake, reached the way the
    // app reaches it: `getDesktopBridge()` off `window.desktop`.
    (window as unknown as { desktop: unknown }).desktop = shell.bridge;
    view.rerender(meter(false, hearSound));
    view.rerender(meter(true, hearSound));

    act(() => shell.emitLevel({ mic: 0, systemAudio: 0 }));
    const quiet = Math.max(...barHeights(view.host));
    expect(new Set(barHeights(view.host)).size).toBe(1);

    act(() => shell.emitLevel({ mic: 0.9, systemAudio: 0 }));
    const loud = Math.max(...barHeights(view.host));
    expect(loud).toBeGreaterThan(quiet);
    expect(new Set(barHeights(view.host)).size).toBeGreaterThan(1);

    act(() => shell.emitLevel({ mic: 0.05, systemAudio: 0 }));
    expect(Math.max(...barHeights(view.host))).toBeLessThan(loud);

    view.unmount();
    delete (window as unknown as { desktop?: unknown }).desktop;
  });

  test("a meeting that is not recording subscribes to nothing, and says nothing", () => {
    const shell = fakeDesktopBridge({ capabilities: { mic: true } });
    const bridgeOf = (() => shell.bridge) as unknown as () => never;
    const view = mount(createElement(Probe, { live: false, bridgeOf }));

    expect(read(view.host)).toBe("null");
    expect(shell.listenerCount()).toBe(0);

    view.rerender(createElement(Probe, { live: true, bridgeOf }));
    expect(shell.listenerCount()).toBe(1);
    act(() => shell.emitLevel({ mic: 0.5, systemAudio: 0.25 }));
    expect(read(view.host)).toBe("0.5");

    /*
      And going quiet is not the same as going away: a paused meeting passes
      `live={false}`, which drops the subscription AND the last reading. A hook
      that kept the number would leave a bar standing at whatever the room was
      doing when somebody pressed pause — a meter claiming a closed microphone
      is hearing them, which is the same lie in the other direction.
    */
    view.rerender(createElement(Probe, { live: false, bridgeOf }));
    expect(read(view.host)).toBe("null");
    expect(shell.listenerCount()).toBe(0);

    view.rerender(createElement(Probe, { live: true, bridgeOf }));
    view.unmount();
    expect(shell.listenerCount()).toBe(0);
  });

  test("a surface with no shell behind it reports no meter rather than silence", () => {
    const view = mount(createElement(Probe, { live: true, bridgeOf: (() => null) as never }));
    expect(read(view.host)).toBe("null");
    view.unmount();
  });
});

describe("the phone has a meter of its own now", () => {
  /*
    IT DID NOT, AND NOBODY HAD CHECKED.

    This file's subject used to be the desktop shell's bridge, and
    `capture/level.ts` said in as many words that "the phone's `expo-audio` and
    the browser's `MediaRecorder`" cannot produce a level. Half of that was
    false: `expo-audio` meters on both phone platforms, behind one flag nobody
    had set. So every meeting ever recorded on a phone drew a mark that could
    not move, under a design whose own header says *"a meter that responds to
    sound is a capability claim"* — and the owner read the unmoving mark
    exactly as the claim implies, twice: once concluding his microphone was
    dead, once asking why the meter that is supposed to does not.
  */

  function Probe({ live, bridgeOf }: { live: boolean; bridgeOf: () => never }) {
    const level = useAudioLevel(live, bridgeOf as never);
    return createElement("span", { "data-testid": "level" }, String(level));
  }

  const read = (host: HTMLElement) =>
    host.querySelector("[data-testid='level']")?.textContent ?? "";

  const noShell = (() => null) as unknown as () => never;

  test("decibels become a fraction of the mark, with a floor a voice sits above", () => {
    /*
      A **display** floor, not the format's. -160 dBFS is digital silence, and
      a meter scaled across 160 dB leaves a human voice in the top eighth of
      the bar and everything quieter flat — which is the unmoving mark again,
      arrived at by arithmetic instead of by omission.
    */
    expect(meterLevel(0)).toBe(1);
    expect(meterLevel(METER_FLOOR_DB)).toBe(0);
    expect(meterLevel(-160)).toBe(0);
    expect(meterLevel(METER_FLOOR_DB / 2)).toBeCloseTo(0.5, 5);
    // Speech at arm's length is around -25 to -15 dBFS, and it has to read as
    // loud rather than as a rounding error above the floor.
    expect(meterLevel(-20)).toBeGreaterThan(0.5);
    expect(meterLevel(-40)).toBeLessThan(meterLevel(-20)!);
    // Above full scale is clipping, not a bar taller than the mark.
    expect(meterLevel(6)).toBe(1);
  });

  test("no reading is `null`, and never zero", () => {
    /*
      The distinction the whole meter rests on: `SoundMeter` draws a different
      mark for "nothing can tell you" than for "listening, and the room is
      quiet". `metering` is absent from a recorder that was not asked for it
      and from one that is not running, and `20 * log10(0)` is `-Infinity` on
      Android's path. None of those is a quiet room.
    */
    expect(meterLevel(undefined)).toBeNull();
    expect(meterLevel(null)).toBeNull();
    expect(meterLevel(Number.NaN)).toBeNull();
    expect(meterLevel(-Infinity)).toBeNull();
    expect(meterLevel("-20" as unknown as number)).toBeNull();
    // ...and a real silence is 0, which is a reading and draws the live floor.
    expect(meterLevel(-160)).toBe(0);
  });

  test("with no shell, the recorder's own readings reach the leaf", () => {
    const view = mount(createElement(Probe, { live: true, bridgeOf: noShell }));
    // Nothing published yet is not silence.
    expect(read(view.host)).toBe("null");

    act(() => publishRecorderLevel(0.75));
    expect(read(view.host)).toBe("0.75");

    act(() => publishRecorderLevel(0));
    expect(read(view.host)).toBe("0");

    // And the recorder saying it has no reading is carried through as itself.
    act(() => publishRecorderLevel(null));
    expect(read(view.host)).toBe("null");

    view.unmount();
  });

  test("a meeting that is not recording hears nothing from the recorder either", () => {
    /*
      Same rule as the bridge half: `live={false}` is a paused or finished
      meeting, and a meter left standing at whatever the room was doing when
      somebody pressed pause claims a closed microphone is hearing them.
    */
    const view = mount(createElement(Probe, { live: true, bridgeOf: noShell }));
    act(() => publishRecorderLevel(0.6));
    expect(read(view.host)).toBe("0.6");

    view.rerender(createElement(Probe, { live: false, bridgeOf: noShell }));
    expect(read(view.host)).toBe("null");

    // Unsubscribed, not merely ignored: a publish while paused changes nothing.
    act(() => publishRecorderLevel(0.9));
    expect(read(view.host)).toBe("null");

    view.unmount();
    // And an unmounted probe is not still being written into.
    act(() => publishRecorderLevel(0.4));
  });

  test("the shell is preferred where there is one, because it hears more", () => {
    /*
      A phone's meter is the microphone. The shell's is the louder of the
      microphone and the machine's own audio, which is the honest answer to
      "is this recording hearing anything" on a call. So a surface with a
      bridge listens to the bridge, and a publish from a recorder that is not
      the one it is watching cannot move it.
    */
    const shell = fakeDesktopBridge({ capabilities: { mic: true } });
    const bridgeOf = (() => shell.bridge) as unknown as () => never;
    const view = mount(createElement(Probe, { live: true, bridgeOf }));

    act(() => shell.emitLevel({ mic: 0.25, systemAudio: 0.8 }));
    expect(read(view.host)).toBe("0.8");

    act(() => publishRecorderLevel(0.1));
    expect(read(view.host)).toBe("0.8");

    view.unmount();
  });
});
