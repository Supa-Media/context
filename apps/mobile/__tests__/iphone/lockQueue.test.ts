/** One card, kept as the meeting is, however slow the iPhone answers. */
import { describe, expect, test } from "@jest/globals";
import type { LiveActivityVariants } from "../../features/meetings/liveCard/voltraTypes";
import type { MeetingActivityControl, MeetingActivityPayload } from "../../features/meetings/activityCore";
import { liveCard, type CardDoor } from "../../features/meetings/liveCard/card";

const A = "mtg_aaaaaaaaaaaaaaaaaaaa";
const B = "mtg_bbbbbbbbbbbbbbbbbbbb";
const key = (n: number) => String(n).padStart(64, "0");
const at = (n: number, meetingId = A): MeetingActivityPayload => ({ meetingId, controlToken: key(n), title: `v${n}`, phase: "recording", recordedMs: n, recordingSince: 1 });
const settled = async () => { for (let turn = 0; turn < 40; turn += 1) await Promise.resolve(); };

/** An iPhone that answers each change only when told to (`slow`), or at once. */
function iPhone({ slow = false, enabled = true } = {}) {
  const said: string[] = [];
  const live = new Set<string>();
  const waiting: (() => void)[] = [];
  let fails = 0;
  let listener: ((tap: { source: string; identifier: string }) => void) | null = null;
  const answer = async (words: string, then: () => void) => {
    said.push(words);
    if (slow) await new Promise<void>((resolve) => waiting.push(resolve));
    if (fails > 0) { fails -= 1; throw new Error("not now"); }
    then();
  };
  const title = (card: LiveActivityVariants) => (card as unknown as { title: string }).title;
  const door: CardDoor = {
    enabled: () => enabled,
    draw: (payload) => ({ title: payload.title }) as unknown as LiveActivityVariants,
    start: (name, card, link) => answer(`start ${name} ${title(card)} ${link}`, () => live.add(name)),
    update: (name, card) => answer(`update ${name} ${title(card)}`, () => {}),
    active: (name) => live.has(name),
    stop: async (name) => { if (!live.has(name)) throw new Error("notFound"); await answer(`stop ${name}`, () => live.delete(name)); },
    stopAll: () => answer("stopAll", () => live.clear()),
    taps: (hear) => { listener = hear; return () => { listener = null; }; },
  };
  return {
    door, said, live,
    next: async () => { waiting.shift()?.(); await settled(); },
    failNext: () => { fails += 1; },
    tap: (source: string, identifier: string) => listener?.({ source, identifier }),
    hears: () => listener !== null,
  };
}

describe("the recording card", () => {
  test("starts once, then only changes, and goes when the meeting ends", async () => {
    const phone = iPhone();
    const card = liveCard(phone.door);
    card.update(at(1));
    await settled();
    card.update(at(2));
    await settled();
    card.end(A);
    await settled();
    expect(phone.said).toEqual([`start ${A} v1 context://meetings/${A}`, `update ${A} v2`, `stop ${A}`]);
  });

  test("while one change is under way only the newest waits, and two never run together", async () => {
    const phone = iPhone({ slow: true });
    const card = liveCard(phone.door);
    for (const n of [1, 2, 3, 4]) card.update(at(n));
    await settled();
    expect(phone.said).toHaveLength(1);
    await phone.next();
    expect(phone.said.slice(1)).toEqual([`update ${A} v4`]);
    await phone.next();
    expect(phone.said).toHaveLength(2);
  });

  test("a meeting that ends before its card is up leaves no card behind", async () => {
    const phone = iPhone({ slow: true });
    const card = liveCard(phone.door);
    card.update(at(1));
    await settled();
    card.end(A);
    await settled();
    await phone.next();
    await phone.next();
    expect(phone.said.at(-1)).toBe(`stop ${A}`);
    expect(phone.live.size).toBe(0);
  });

  test("the next meeting's card takes the last one's place, and a late end for the last leaves it alone", async () => {
    const phone = iPhone();
    const card = liveCard(phone.door);
    card.update(at(1));
    await settled();
    card.update(at(2, B));
    card.end(A);
    await settled();
    expect([...phone.live]).toEqual([B]);
  });

  test("a card left over from an app that was closed is cleared, and one that is live is not", async () => {
    const phone = iPhone();
    phone.live.add("mtg_left");
    const card = liveCard(phone.door);
    card.reconcile(null);
    await settled();
    expect(phone.live.size).toBe(0);
    card.update(at(1));
    await settled();
    card.reconcile(A);
    await settled();
    expect([...phone.live]).toEqual([A]);
  });

  test("cleared and started in one breath, the new card stays", async () => {
    const phone = iPhone({ slow: true });
    const card = liveCard(phone.door);
    card.reconcile(null);
    card.update(at(1));
    await settled();
    for (let turn = 0; turn < 4; turn += 1) await phone.next();
    expect([...phone.live]).toEqual([A]);
  });

  test("swiped away, it stays away for that meeting and comes back for the next", async () => {
    const phone = iPhone();
    const card = liveCard(phone.door);
    card.update(at(1));
    await settled();
    phone.live.clear();
    card.update(at(2));
    await settled();
    card.update(at(3));
    await settled();
    expect(phone.live.size).toBe(0);
    expect(phone.said.filter((each) => each.startsWith("start"))).toHaveLength(1);
    card.update(at(4, B));
    await settled();
    expect([...phone.live]).toEqual([B]);
  });

  test("swiped away, then the meeting ends before the card was drawn again: the next meeting still gets its card", async () => {
    const phone = iPhone();
    const card = liveCard(phone.door);
    card.update(at(1));
    await settled();
    phone.live.clear();
    card.end(A);
    await settled();
    card.update(at(2, B));
    await settled();
    expect([...phone.live]).toEqual([B]);
  });

  test("swiped away, a pause that failed doesn't bring it back", async () => {
    const phone = iPhone();
    const card = liveCard(phone.door);
    card.update(at(1));
    await settled();
    phone.live.clear();
    card.end(A);
    card.update(at(3));
    await settled();
    expect(phone.live.size).toBe(0);
  });

  test("an iPhone that fails stops nothing: nobody hears of it, and the next change tries again", async () => {
    const phone = iPhone();
    const card = liveCard(phone.door);
    phone.failNext();
    expect(() => card.update(at(1))).not.toThrow();
    await settled();
    expect(phone.live.size).toBe(0);
    card.update(at(2));
    await settled();
    expect([...phone.live]).toEqual([A]);
  });

  test("with Live Activities turned off in Settings nothing is drawn", async () => {
    const phone = iPhone({ enabled: false });
    const card = liveCard(phone.door);
    expect(card.available()).toBe(false);
    card.update(at(1));
    await settled();
    expect(phone.said).toEqual([]);
  });

  test("a press is for the meeting on the card, whatever iOS calls the card; anything else says nothing", () => {
    const phone = iPhone();
    const heard: MeetingActivityControl[] = [];
    const card = liveCard(phone.door);
    const stop = card.onControl?.((control) => heard.push(control));
    phone.tap("6F1D0C3A-IOS", `pause:${key(7)}`);
    expect(heard).toEqual([]);
    card.update(at(7));
    phone.tap("6F1D0C3A-IOS", `pause:${key(7)}`);
    for (const wrong of ["pause:guess", `resume:${key(7)}`, `delete:${key(7)}`, "", "end"]) phone.tap("6F1D0C3A-IOS", wrong);
    expect(heard).toEqual([{ meetingId: A, action: "pause", controlToken: key(7) }]);
    stop?.();
    expect(phone.hears()).toBe(false);
  });
});
