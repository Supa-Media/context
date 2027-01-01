/**
 * @jest-environment jsdom
 */

/**
 * Context's part of what Meetings puts over every page (`features/meetings/host/`): when it is up, and where
 * it leads (SUPA-543). A recording nothing on the screen speaks of must not happen.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

const mockWent: string[] = [];
let mockPath = "/";
let mockQuery: { settings?: string } = {};
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) }));
jest.mock("expo-router", () => ({
  useFocusEffect: (effect: () => void | (() => void)) => (require("react") as typeof import("react")).useEffect(effect, [effect]),
  useRouter: () => ({ push: (href: string) => mockWent.push(`push ${href}`) }),
  useLocalSearchParams: () => mockQuery,
  useGlobalSearchParams: () => mockQuery,
  usePathname: () => mockPath,
}));

import { act, createElement as h, Fragment, type ReactElement } from "react";
import * as bundled from "../../../features/console/plugins/bundledEverywhere";
import * as plain from "../../../features/console/plugins/noEverywhere";
import { useCarriesMeeting } from "../../../features/meetings/carried";
import { useOffersPillRoom, type PillRoom } from "../../../features/meetings/components/pillRoom";
import { noteHref } from "../../../features/console/nav";
import { meetings } from "../../../features/meetings/controller";
import { meetingInConsoleHref } from "../../../features/meetings/route";
import { NextUp } from "../../../features/meetings/host/NextUp";
import { ConsoleLiveMeeting, FloatingRecordingPill } from "../../../features/meetings/host/RecordingPill";
import { StrandedBar } from "../../../features/meetings/host/StrandedBar";
import { useShowsMeeting } from "../../../features/meetings/shownMeeting";
import { close, draw } from "./draw";
import { device, ID, NOTE, NOW, over, planned, record } from "./madeUp";
import { SCREENS } from "./states";

const OTHER = "mtg_3333333333333333333";
const running = record({ state: "recording" });
const carriedOn = record({ state: "recording" }, { continues: { path: NOTE, meetingId: OTHER, offsetMs: 0 } as never });

interface Around {
  readonly path?: string;
  readonly settings?: true;
  readonly room?: PillRoom;
  readonly carried?: boolean;
  readonly shown?: boolean;
  readonly wide?: true;
}
/** What else is on the screen, which the console says as it is drawn. */
function Rest({ room = "words", carried = false, shown = false }: Around) {
  useOffersPillRoom(room);
  useCarriesMeeting(carried);
  useShowsMeeting(shown);
  return null;
}

/** What is drawn, and where pressing it leads. */
async function read(part: ReactElement, on: ReturnType<typeof device>, around: Around = {}, press: string[] = []) {
  mockPath = around.path ?? "/";
  mockQuery = around.settings ? { settings: "home" } : {};
  mockWent.length = 0;
  const { box } = await draw({ ...SCREENS[0]!, draw: () => h(Fragment, null, h(Rest, around), part) }, { name: "", device: on, says: [] }, around.wide ? "computer" : "phone");
  const words = box.textContent;
  for (const id of press) act(() => box.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.click());
  return { words, up: words !== "", went: [...mockWent] };
}

beforeEach(() => void jest.useFakeTimers({ now: NOW }));
afterEach(() => {
  close();
  jest.useRealTimers();
});

const OWN_PAGE = `/meetings/${ID}`;
test.each<[string, string | null, Around, ReturnType<typeof device>?]>([
  ["over any page", OWN_PAGE, {}],
  ["on a computer", meetingInConsoleHref(ID), { wide: true }],
  ["over a note, whose bar has keys at both ends", OWN_PAGE, { room: "time" }],
  ["beside Search", OWN_PAGE, { room: "beside" }],
  ["on the meeting's own page", null, { shown: true }],
  ["where the console has it in its title bar", null, { carried: true, wide: true }],
  ["in Settings, over either of those", meetingInConsoleHref(ID), { settings: true, carried: true, shown: true, wide: true }],
  ["at the meeting's address on a phone", null, { path: OWN_PAGE }],
  ["in Settings, at that address", OWN_PAGE, { path: OWN_PAGE, settings: true }],
  ["over the note it carries on", noteHref("harbor", NOTE), { wide: true }, device([carriedOn])],
  ["for a meeting with nowhere to go yet", OWN_PAGE, {}, device([{ ...carriedOn, destination: null }])],
  ["with nothing recording", null, {}, device([over("finalizing")])],
])("the pill %s", async (_name, leads, around, on = device([running])) => {
  const { up, went, words } = await read(h(FloatingRecordingPill), on, around, ["recording-pill"]);
  expect([up, went]).toEqual(leads === null ? [false, []] : [true, [`push ${leads}`]]);
  if (up) expect(words!.includes("Recording")).toBe(around.room === undefined);
});

test("a narrow phone's pill says the time alone, and a visitor's opens over the homepage", async () => {
  const shown: string[] = [];
  const onOpen = (id: string) => void shown.push(id);
  {
    const { box } = await draw({ ...SCREENS[0]!, draw: () => h(FloatingRecordingPill, { onOpen }) }, { name: "", device: device([running]), says: [], press: ["recording-pill"] }, "phone");
    Object.defineProperty(document.documentElement, "clientWidth", { value: 360, configurable: true });
    act(() => void window.dispatchEvent(new Event("resize")));
    expect(box.textContent).toBe("18:00");
  }
  expect(shown).toEqual([ID]);
});

test("the title bar's pill opens the meeting, and goes on the meeting's own page", async () => {
  const opened = jest.fn();
  for (const shown of [undefined, true] as const) {
    const { up } = await read(h(ConsoleLiveMeeting, { onOpen: () => opened() }), device([running]), { shown, wide: true }, ["console-live-meeting"]);
    expect(up).toBe(shown === undefined);
  }
  expect(opened).toHaveBeenCalledTimes(1);
});

test.each<[string, boolean, Around, ReturnType<typeof device>]>([
  ["for one that was not saved", true, {}, device([over("failed")])],
  ["for several", true, { wide: true }, device([over("failed"), over("failed", { id: OTHER })])],
  ["over the first one's own page", false, { path: `/meetings/${ID}` }, device([over("failed"), over("failed", { id: OTHER })])],
  ["while another records", false, {}, device([over("failed"), record({ state: "recording", id: OTHER })])],
  ["with nothing to say", false, {}, device([over("finalizing")])],
])("the notice %s", async (_name, up, around, on) => {
  const { went, ...is } = await read(h(StrandedBar, { bottomInset: 34 }), on, around, ["stranded-bar-open"]);
  expect([is.up, went]).toEqual(up ? [true, [`push ${OWN_PAGE}`]] : [false, []]);
});

test("the next meeting's card reads the calendars, and says when it is up and what was joined", async () => {
  const said: unknown[] = [];
  const card = (hidden: boolean) => h(NextUp, { hidden, onJoin: ({ id }) => void said.push(id), onUp: (up) => void said.push(up) });
  const calendar = { meetings: [planned("a", "Leadership weekly", 1)] };
  const { box } = await draw({ ...SCREENS[0]!, draw: () => card(false) }, { name: "", device: device(), calendar, press: ["next-up-join"], says: [] }, "computer");
  expect(box.textContent).toContain("Leadership weekly");
  await act(async () => void meetings.set(device([running])));
  expect(box.textContent).toBe("");
  expect(said).toEqual([true, "a", false]);
  expect((await draw({ ...SCREENS[0]!, draw: () => card(true) }, { name: "", device: device(), calendar, says: [] }, "computer")).box.textContent).toBe("");
});

test("built without the app, the same names draw nothing", async () => {
  expect(Object.keys(plain).sort()).toEqual(Object.keys(bundled).sort());
  for (const Part of Object.values(plain)) if (typeof Part === "function" && Part !== plain.useMeetingOnNote) expect((await read(h(Part as typeof plain.RecordingPill, {}), device([running, over("failed")]))).up).toBe(false);
});
