/**
 * @jest-environment jsdom
 */

/**
 * Settings › Check-ins, quiet hours and more (Dev2, 2026-11-13): the settings
 * Tex changes by text, as switches. Each change goes to the gateway as the
 * Tex page's `setting.set`, the handler a text uses, and a refused one is put
 * back and said.
 *
 * ## Sabotage record
 *
 *  1. The optimistic value kept after a refusal. → `a refused change goes back and says why` fails.
 *  2. `setting.set` sent for a group chat's key instead of "me". → every test reading `sent` fails.
 *  3. Quiet hours "Turn off" sending "" instead of "off". → `quiet hours save the words, and turn off` fails.
 *  4. `Remove` left on for the last time. → `the last time can't be removed` fails.
 *  5. "Add" left on at six. → `six is the most` fails.
 *  6. Changes sent at once instead of in order. → `changes go one at a time` fails.
 *  7. The last time's reason dropped. → `the last time can't be removed` fails.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";

jest.mock("convex/react", () => ({ useConvex: () => undefined }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement, useCallback, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TexHabitsFrom } from "../features/console/settings/panels/TexHabits";
import type { TexPageSource } from "../features/tex/page/texPageSource";
import type { PageAction, TexHabits } from "../features/tex/page/texPageTypes";

let root: Root | null = null;
let host: HTMLElement | null = null;
const sent: { chat: string; action: PageAction }[] = [];
let refuse: string | null = null;
let hold: Promise<void> | null = null;

function source(habits: TexHabits | null): TexPageSource {
  return {
    list: async () => (habits === null ? { kind: "failed" } : { kind: "ok", value: { items: [], habits } }),
    act: async (chat: string, action: PageAction) => {
      sent.push({ chat, action });
      await hold;
      return refuse === null ? { ok: true } : { ok: false, error: refuse };
    },
  } as unknown as TexPageSource;
}

const START: TexHabits = { checkins: true, checkinTimes: "10:00 AM, 2:00 PM, 6:00 PM", quietHours: "", pings: "strict", overnight: true, tidy: false };

/** Tex's page as `TexPanel` holds it: the Check-in times page opens over the groups and closes back to them. */
function Page({ from }: { from: TexPageSource }) {
  const [onTimes, setOnTimes] = useState(false);
  const openTimes = useCallback(() => setOnTimes(true), []);
  const closeTimes = useCallback(() => setOnTimes(false), []);
  return createElement(TexHabitsFrom, { source: from, onTimes, openTimes, closeTimes });
}

async function render(habits: TexHabits | null = START) {
  const from = source(habits); // one source for every render, as the live page keeps
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(createElement(Page, { from }));
  });
  return host;
}

function byTestId(id: string): HTMLElement {
  const found = host!.querySelector(`[data-testid="${id}"]`);
  if (found === null) throw new Error(`no ${id}`);
  return found as HTMLElement;
}

/** What a reader sees: a time keeps its AM on the same line with a no-break space. */
const said = (id: string) => byTestId(id).textContent!.replaceAll("\u00a0", " ");

const press = (id: string) => act(async () => byTestId(id).click());

async function type(id: string, words: string) {
  const box = byTestId(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), "value")!.set!.call(box, words);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  sent.length = 0;
  refuse = null;
  hold = null;
});

describe("Settings › Check-ins, quiet hours and more", () => {
  test("every by-text setting shows its value", async () => {
    const view = await render({ ...START, quietHours: "11 pm to 7 am" });
    expect(byTestId("tex-habit-checkins").getAttribute("aria-checked")).toBe("true");
    expect(said("tex-habit-quiet-value")).toBe("11 PM to 7 AM");
    expect(byTestId("tex-habit-pings-value").textContent).toBe("Important only");
    expect(byTestId("tex-habit-overnight").getAttribute("aria-checked")).toBe("true");
    expect(byTestId("tex-habit-tidy").getAttribute("aria-checked")).toBe("false");
    expect(view.textContent).not.toContain("Text Tex");
  });

  test("a switch sends its setting for their own chat and shows the new value", async () => {
    await render();
    await press("tex-habit-checkins");
    await press("tex-habit-tidy");
    expect(sent).toEqual([
      { chat: "me", action: { type: "setting.set", key: "checkins", value: false } },
      { chat: "me", action: { type: "setting.set", key: "tidy", value: true } },
    ]);
    expect(byTestId("tex-habit-checkins").getAttribute("aria-checked")).toBe("false");
    expect(byTestId("tex-habit-tidy").getAttribute("aria-checked")).toBe("true");
  });

  test("quiet hours save the words, and turn off", async () => {
    await render();
    expect(byTestId("tex-habit-quiet-value").textContent).toBe("None");
    await press("tex-habit-quiet-change");
    await type("tex-habit-quiet-field", "10 pm to 6 am");
    await press("tex-habit-quiet-save");
    expect(sent.at(-1)).toEqual({ chat: "me", action: { type: "setting.set", key: "quiet_hours", value: "10 pm to 6 am" } });
    expect(said("tex-habit-quiet-value")).toBe("10 PM to 6 AM");
    await press("tex-habit-quiet-change");
    await press("tex-habit-quiet-off");
    expect(sent.at(-1)).toEqual({ chat: "me", action: { type: "setting.set", key: "quiet_hours", value: "off" } });
    expect(byTestId("tex-habit-quiet-value").textContent).toBe("None");
  });

  test("texts from other AIs pick one of four levels", async () => {
    await render();
    await press("tex-habit-pings-change");
    await press("tex-habit-pings-emergencies");
    expect(sent.at(-1)).toEqual({ chat: "me", action: { type: "setting.set", key: "pings", value: "emergencies" } });
    expect(byTestId("tex-habit-pings-value").textContent).toBe("Emergencies only");
  });

  test("a refused change goes back and says why", async () => {
    await render();
    refuse = "invalid";
    await press("tex-habit-quiet-change");
    await type("tex-habit-quiet-field", "whenever");
    await press("tex-habit-quiet-save");
    expect(byTestId("tex-habit-quiet-value").textContent).toBe("None");
    expect(byTestId("tex-habits-unsaved").textContent).toContain("11 pm to 7 am");
    refuse = "failed";
    await press("tex-habit-overnight");
    expect(byTestId("tex-habit-overnight").getAttribute("aria-checked")).toBe("true");
    expect(byTestId("tex-habits-unsaved").textContent).toBe("Not saved. Try again.");
  });

  test("an unreadable read says so instead of drawing guesses", async () => {
    const view = await render(null);
    expect(byTestId("tex-habits-failed")).toBeTruthy();
    expect(view.querySelector('[data-testid="tex-habits"]')).toBeNull();
  });

  describe("check-in times", () => {
    const last = () => sent.at(-1)?.action;
    const off = (id: string) => byTestId(id).getAttribute("aria-disabled") === "true" || (byTestId(id) as HTMLButtonElement).disabled === true;
    const add = async (words: string) => {
      await press("tex-checkin-add");
      await type("tex-checkin-new", words);
      await press("tex-checkin-new-add");
    };

    test("the row says them, and what quiet hours do to one inside", async () => {
      await render({ ...START, checkinTimes: "10:00 AM, 11:00 PM", quietHours: "10 pm to 7 am" });
      expect(said("tex-habit-times-value")).toBe("10:00 AM · 11:00 PM");
      expect(said("tex-habit-times-held")).toBe("Quiet hours are 10 PM to 7 AM. A check-in that falls inside them is held and sent at 7 AM.");
      await press("tex-habit-times-change");
      expect(said("tex-checkin-time-1380")).toContain("Held until 7 AM");
      expect(byTestId("tex-checkin-time-600").textContent).not.toContain("Held");
    });

    test("adding and removing save the whole list, in order", async () => {
      await render();
      await press("tex-habit-times-change");
      await add("8:30 am");
      expect(last()).toEqual({ type: "setting.set", key: "checkin_times", value: "8:30 AM, 10:00 AM, 2:00 PM, 6:00 PM" });
      await press("tex-checkin-remove-840");
      expect(last()).toEqual({ type: "setting.set", key: "checkin_times", value: "8:30 AM, 10:00 AM, 6:00 PM" });
    });

    test("words that aren't one new time are said and not sent", async () => {
      await render();
      await press("tex-habit-times-change");
      for (const words of ["noonish", "9", "8 am, 9 am", "2 pm"]) {
        await add(words);
        expect(sent).toEqual([]);
        await press("tex-checkin-new-cancel");
      }
    });

    test("the last time can't be removed", async () => {
      await render({ ...START, checkinTimes: "9:00 AM" });
      await press("tex-habit-times-change");
      expect(off("tex-checkin-remove-540")).toBe(true);
      expect(said("tex-checkin-time-540")).toContain("Turn check-ins off to have none");
    });

    test("six is the most", async () => {
      await render({ ...START, checkinTimes: "8 am, 10 am, 12 pm, 2 pm, 4 pm, 6 pm" });
      await press("tex-habit-times-change");
      expect(off("tex-checkin-add")).toBe(true);
      expect(byTestId("tex-checkin-times").textContent).toContain("6 is the most in a day");
    });

    test("with check-ins off the times are kept, and only their Change is off", async () => {
      await render({ ...START, checkins: false });
      expect(byTestId("tex-habit-times-value").textContent).toBe("Kept, not used while check-ins are off");
      expect(off("tex-habit-times-change")).toBe(true);
      expect(off("tex-habit-quiet-change")).toBe(false);
    });

    test("a refused change goes back and says so on the page", async () => {
      await render();
      await press("tex-habit-times-change");
      refuse = "failed";
      await press("tex-checkin-remove-840");
      expect(byTestId("tex-checkin-time-840")).toBeTruthy();
      expect(byTestId("tex-checkin-unsaved").textContent).toBe("Not saved. Try again.");
    });

    test("changes go one at a time", async () => {
      await render();
      await press("tex-habit-times-change");
      let release = () => {};
      hold = new Promise<void>((done) => (release = done));
      await press("tex-checkin-remove-600");
      await press("tex-checkin-remove-840");
      expect(sent).toHaveLength(1);
      await act(async () => release());
      expect(sent).toHaveLength(2);
      expect(last()).toEqual({ type: "setting.set", key: "checkin_times", value: "6:00 PM" });
    });
  });
});
