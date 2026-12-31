/**
 * @jest-environment jsdom
 */

/**
 * Context's part of what Meetings puts over every page (`features/meetings/host/`): it is up, in the same place, and leads
 * to the same page, whenever today's is (SUPA-543). A recording nothing on the screen speaks of must not happen.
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
import { ConsoleLiveMeeting as OldBar } from "../../../features/console/ConsoleLiveMeeting";
import * as bundled from "../../../features/console/plugins/bundledEverywhere";
import * as plain from "../../../features/console/plugins/noEverywhere";
import { useCarriesMeeting } from "../../../features/meetings/carried";
import { useOffersPillRoom, type PillRoom } from "../../../features/meetings/components/pillRoom";
import { FloatingRecordingPill as OldPill } from "../../../features/meetings/components/RecordingPill";
import { StrandedBar as OldNotice } from "../../../features/meetings/components/StrandedBar";
import { meetings } from "../../../features/meetings/controller";
import { NextUp } from "../../../features/meetings/host/NextUp";
import { ConsoleLiveMeeting, FloatingRecordingPill } from "../../../features/meetings/host/RecordingPill";
import { StrandedBar } from "../../../features/meetings/host/StrandedBar";
import { useShowsMeeting } from "../../../features/meetings/shownMeeting";
import { close, draw } from "./draw";
import { lines } from "./lines";
import { said as spoken, saidNow } from "./redrawn";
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
  const [page, words] = [lines([box]), spoken([box])];
  for (const id of press) act(() => box.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.click());
  return { page, spoken: words, up: box.textContent !== "", went: [...mockWent] };
}

beforeEach(() => void jest.useFakeTimers({ now: NOW }));
afterEach(() => {
  close();
  jest.useRealTimers();
});

test.each<[string, boolean, Around, ReturnType<typeof device>?]>([
  ["over any page", true, {}],
  ["on a computer", true, { wide: true }],
  ["over a note, whose bar has keys at both ends", true, { room: "time" }],
  ["beside Search", true, { room: "beside" }],
  ["on the meeting's own page", false, { shown: true }],
  ["where the console has it in its title bar", false, { carried: true, wide: true }],
  ["in Settings, over either of those", true, { settings: true, carried: true, shown: true, wide: true }],
  ["at the meeting's address on a phone", false, { path: `/meetings/${ID}` }],
  ["in Settings, at that address", true, { path: `/meetings/${ID}`, settings: true }],
  ["over the note it carries on", true, { wide: true }, device([carriedOn])],
  ["for a meeting with nowhere to go yet", true, {}, device([{ ...carriedOn, destination: null }])],
  ["with nothing recording", false, {}, device([over("finalizing")])],
])("the pill is as today's %s", async (_name, up, around, on = device([running])) => {
  const before = await read(h(OldPill), on, around, ["recording-pill"]);
  expect(await read(h(FloatingRecordingPill), on, around, ["recording-pill"])).toEqual(before);
  expect(before.up).toBe(up);
  expect(before.went).toHaveLength(up ? 1 : 0);
});

test("a narrow phone's pill says the time alone, and a visitor's opens over the homepage", async () => {
  const shown: string[] = [];
  const onOpen = (id: string) => void shown.push(id);
  for (const pill of [OldPill, FloatingRecordingPill]) {
    const { box } = await draw({ ...SCREENS[0]!, draw: () => h(pill, { onOpen }) }, { name: "", device: device([running]), says: [], press: ["recording-pill"] }, "phone");
    Object.defineProperty(document.documentElement, "clientWidth", { value: 360, configurable: true });
    act(() => void window.dispatchEvent(new Event("resize")));
    expect(box.textContent).toBe("18:00");
  }
  expect(shown).toEqual([ID, ID]);
});

test("the title bar's pill is as today's, and goes on the meeting's own page", async () => {
  const opened = jest.fn();
  for (const shown of [undefined, true] as const) {
    const before = await read(h(OldBar, { onOpen: () => opened() }), device([running]), { shown, wide: true }, ["console-live-meeting"]);
    expect(await read(h(ConsoleLiveMeeting, { onOpen: () => opened() }), device([running]), { shown, wide: true }, ["console-live-meeting"])).toEqual(before);
    expect(before.up).toBe(shown === undefined);
  }
  expect(opened).toHaveBeenCalledTimes(2);
});

test.each<[string, boolean, Around, ReturnType<typeof device>]>([
  ["for one that was not saved", true, {}, device([over("failed")])],
  ["for several", true, { wide: true }, device([over("failed"), over("failed", { id: OTHER })])],
  ["over the first one's own page", false, { path: `/meetings/${ID}` }, device([over("failed"), over("failed", { id: OTHER })])],
  ["while another records", false, {}, device([over("failed"), record({ state: "recording", id: OTHER })])],
  ["with nothing to say", false, {}, device([over("finalizing")])],
])("the notice is as today's %s", async (_name, up, around, on) => {
  // Its look was changed on purpose (`redrawn.ts`).
  const { page: _old, ...before } = await read(h(OldNotice, { bottomInset: 34 }), on, around, ["stranded-bar-open"]);
  const { page: _new, ...after } = await read(h(StrandedBar, { bottomInset: 34 }), on, around, ["stranded-bar-open"]);
  expect(after).toEqual({ ...before, spoken: saidNow(before.spoken) });
  expect(before.up).toBe(up);
  expect(before.went).toEqual(up ? [`push /meetings/${ID}`] : []);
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
  for (const Part of Object.values(plain)) expect((await read(h(Part, {}), device([running, over("failed")]))).up).toBe(false);
});
