import { describe, expect, test } from "@jest/globals";
import { OFFICE_FIXTURE, OFFICE_PEOPLE } from "../../../features/e2e/OfficeFixture";
import { holderOf, seatLabel } from "../../../../../packages/organization/screens/page/orgTree";
import { peopleNames, personWords } from "../../../../../packages/organization/screens/page/people";
import { BREAK, botCounts, bottleneckLine, castBottleneck, castOffice, DESKS, handleWords, LOUNGE, mailPairs, rateFigure, seatsWaiting, tagWords } from "../../../../../packages/organization/screens/office/officeCast";
import type { OrgLivePosition, OrgLiveSnapshot } from "../../../../../packages/organization/screens/office/officeModel";
import { spreadTags } from "../../../../../packages/organization/screens/office/officeScene";
import { readOrgLive } from "../../../../../packages/organization/screens/office/orgLiveClient";

/**
 * The office as the approved mockup seats it (`officeCast.ts`). Sabotage record: grouping by seat instead of holder
 * fails "a holder of two seats is one figure"; dropping the members lookup fails "people are named by handle"; letting
 * the bot's own asks go uncounted fails "waiting counts a bot's asks"; dropping the floor capacity check fails "no
 * desk is used twice".
 */

const owe = (working: number, waiting: number) => ({ open: working + waiting, working, waiting, overdue: 0 });
const cast = castOffice(OFFICE_FIXTURE, OFFICE_PEOPLE);
const byName = new Map(cast.members.map((m) => [m.name, m] as const));

describe("castOffice", () => {
  test("a holder of two seats is one figure with both seats", () => {
    const tally = cast.members.filter((m) => m.id === "tally");
    expect(tally).toHaveLength(1);
    expect(tally[0].seats.map((s) => s.id)).toEqual(["pos-4", "pos-5"]);
    expect(cast.bySeat.get("pos-5")).toBe("tally");
  });

  test("people are named by handle, never their account id", () => {
    expect(byName.has("@ada")).toBe(true);
    expect(byName.has("@lin")).toBe(true);
    expect(cast.members.some((m) => /^[a-z0-9]{32}$/.test(m.name))).toBe(false);
    const stranger = castOffice(OFFICE_FIXTURE, new Map());
    expect(stranger.members.find((m) => m.kind === "human")?.name).toBe("Someone outside the workspace");
  });

  test("bots are named from their card, else from their handle", () => {
    expect(byName.has("Ledger")).toBe(true);
    expect(handleWords("grok-bot")).toBe("Grok Bot");
    const bare: OrgLiveSnapshot = { at: 0, mail: [], positions: [{ id: "pos-1", title: "A", areas: [], parent: null, holder: { handle: "steve-jobs", kind: "bot" }, obligations: owe(0, 0) }] };
    expect(castOffice(bare).members[0].name).toBe("Steve Jobs");
  });

  test("people and their assistants work in the exec suite, everyone else on their branch's floor", () => {
    const floor = (name: string) => byName.get(name)?.floor;
    for (const name of ["@ada", "Ledger", "@lin", "Pilot", "@jo"]) expect(floor(name)).toBe("exec");
    expect(floor("Forge")).toBe("eng");
    expect(floor("Quill")).toBe("pg");
    expect(floor("Hermes")).toBe("ops");
  });

  test("each person's assistant sits at the desk in front of theirs", () => {
    const desk = (name: string) => byName.get(name)!.desk;
    for (const [helper, person] of [["Ledger", "@ada"], ["Pilot", "@lin"]] as const) {
      expect(desk(helper)[0]).toBe(desk(person)[0]);
      expect(desk(helper)[1]).toBeCloseTo(desk(person)[1] + 2);
    }
  });

  test("an assistant is placed by the chart's powers, not by its title", () => {
    const plain = OFFICE_FIXTURE.positions.map(({ assists: _a, ...p }) => p);
    const without = castOffice({ ...OFFICE_FIXTURE, positions: plain }, OFFICE_PEOPLE);
    expect(without.members.find((m) => m.name === "Pilot")?.floor).toBe("pg");
  });

  test("no desk is used twice, and every desk is one of the mockup's", () => {
    const keys = cast.members.map((m) => m.desk.join(","));
    expect(new Set(keys).size).toBe(keys.length);
    const all = new Set(Object.values(DESKS).flatMap((d) => d.map((s) => s.join(","))));
    for (const key of keys) expect(all.has(key)).toBe(true);
  });

  test("past the floors' desks the rest are listed, never dropped; the exec suite is kept for people", () => {
    const many: OrgLivePosition[] = Array.from({ length: 30 }, (_, n) => ({
      id: `pos-${n + 1}`,
      title: `Seat ${n + 1}`,
      areas: [],
      parent: n === 0 ? null : "pos-1",
      holder: { handle: `bot-${n}`, kind: "bot", status: "online" },
      obligations: owe(0, 0),
    }));
    const big = castOffice({ at: 0, mail: [], positions: many });
    expect(big.members).toHaveLength(20);
    expect(big.overflow).toHaveLength(10);
  });

  test("idle bots stand in the break room, paused ones in the lounge, others at their desk", () => {
    const idle = byName.get("Lumen")!;
    const paused = byName.get("Echo")!;
    const online = byName.get("Quill")!;
    expect(BREAK.some((s) => s[0] === idle.at[0] && s[1] === idle.at[1])).toBe(true);
    expect(LOUNGE.some((s) => s[0] === paused.at[0] && s[1] === paused.at[1])).toBe(true);
    expect(online.at).toEqual([online.desk[0] - 0.2, online.desk[1] - 0.2]);
  });

  test("waiting counts a bot's asks when they outnumber its obligations", () => {
    expect(byName.get("Anvil")!.waiting).toBe(18);
    expect(byName.get("Quill")!.waiting).toBe(7);
  });

  test("tags say a state that is not the plain case", () => {
    expect(tagWords(byName.get("Sieve")!)).toBe("Sieve, offline");
    expect(tagWords(byName.get("Echo")!)).toBe("Echo, paused");
    expect(tagWords(byName.get("Harbor")!)).toBe("Harbor, not started");
    expect(tagWords(byName.get("Socials three")!)).toBe("Socials three, vacant");
  });
});

describe("the cards", () => {
  test("the bottleneck is the bot with most waiting, with the next worst", () => {
    const found = castBottleneck(cast)!;
    expect(found.member.name).toBe("Anvil");
    expect(found.next?.name).toBe("Ledger");
    expect(bottleneckLine(found)).toBe("Needs 151h to clear at this pace. Next: Ledger, 9 waiting.");
    expect(rateFigure(found.perHour)).toBe("0.1");
    expect(rateFigure(null)).toBe("–");
  });

  test("bot counts and the seats with most waiting", () => {
    expect(botCounts(cast)).toEqual({ online: 11, paused: 3, offline: 1, never: 1 });
    const rows = seatsWaiting(cast);
    expect(rows[0]).toMatchObject({ waiting: 18, seat: { id: "pos-6" } });
    expect(rows.every((r, n) => n === 0 || rows[n - 1].waiting >= r.waiting)).toBe(true);
  });

  test("mail flies between the members holding the seats", () => {
    const pairs = mailPairs(OFFICE_FIXTURE, cast);
    expect(pairs[0]).toEqual(["bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2", "quill"]);
    expect(pairs.some(([a, b]) => a === b)).toBe(false);
  });
});

describe("people's handles", () => {
  test("members name accounts by handle", () => {
    const people = peopleNames([
      { userId: "acct1", handle: "ada" },
      { userId: "acct2", name: "Lin" },
      { userId: "acct3" },
    ]);
    expect(people.get("acct1")).toBe("@ada");
    expect(people.get("acct2")).toBe("Lin");
    expect(people.has("acct3")).toBe(false);
    expect(personWords("kn7aaaaaaaaaaaaaaaaaaaaaaaaaaaa1", people)).toBe("Someone outside the workspace");
  });

  test("the org chart names a person's seat by handle", () => {
    const seat = { id: "pos-1", title: "Lead", parent: null, actor: "acct1", kind: "human", areas: [] };
    const people = new Map([["acct1", "@ada"]]);
    expect(holderOf(seat, people)).toBe("@ada");
    expect(seatLabel(seat, people)).toBe("Lead, held by @ada");
    expect(holderOf({ ...seat, kind: "bot", actor: "forge" }, people)).toBe("forge");
  });

  test("the live read keeps each bot's card name and asks", () => {
    const read = readOrgLive({
      served: true,
      at: 1,
      positions: [{ id: "pos-1", holder: { handle: "forge", kind: "bot", status: "online", name: "Forge" }, obligations: {} }],
      bots: [{ handle: "forge", name: "Forge", status: "online", owed: 3 }, { nope: true }],
      mail: [],
    });
    expect(read?.positions[0].holder?.name).toBe("Forge");
    expect(read?.bots).toEqual([{ handle: "forge", name: "Forge", status: "online", owed: 3 }]);
  });
});

describe("tags on the floor", () => {
  test("no two tags overlap, however crowded the floor", () => {
    const crowd = Array.from({ length: 24 }, (_, n) => ({ id: `t${n}`, x: 300 + (n % 4) * 20, y: 200 + Math.floor(n / 4) * 10, w: 90, h: n % 2 ? 37 : 18 }));
    const placed = [...spreadTags(crowd).values()];
    for (const a of placed)
      for (const b of placed) {
        if (a === b) continue;
        const apart = a.x + a.w / 2 <= b.x - b.w / 2 || a.x - a.w / 2 >= b.x + b.w / 2 || a.y + a.h <= b.y || a.y >= b.y + b.h;
        expect(apart).toBe(true);
      }
  });
});
