import { describe, expect, test } from "@jest/globals";
import type { OrgLoad, OrgModel, OrgSeat } from "../features/console/orgApp/model";
import { loads, topSeat, under } from "../features/console/orgApp/model";
import { flight, pile, wallPaths } from "../features/console/orgApp/office/floorDrawing";
import { planColumn, planFloor, type FloorPlan } from "../features/console/orgApp/office/floorPlan";
import { deskOf, roomsOf, tripsOf } from "../features/console/orgApp/office/rooms";
import { COMPANY, COMPANY_LIVE, COMPANY_NOW } from "../features/e2e/orgAppCompany";

const seat = (id: string, parent: string | null, holder: string | null = `h-${id}`): OrgSeat => ({
  id, title: `Title ${id}`, parent, holder: holder === null ? null : { id: holder, name: holder, kind: "bot" }, order: null, path: null, etag: null, writable: false,
});
const company = (seats: OrgSeat[]): OrgModel => ({ seats, areas: [], root: "areas", folders: [], unread: [] });
const NONE: ReadonlyMap<string, OrgLoad> = new Map();
const WIDTHS = [240, 460, 700, 1072, 1600];

/** Every rule a floor keeps, however many sit on it and however wide it is. */
function sound(plan: FloorPlan, width: number) {
  expect(plan.width).toBeLessThanOrEqual(width);
  const over = (a: { x: number; y: number }, aw: number, ah: number, b: { x: number; y: number }, bw: number, bh: number) =>
    a.x + aw > b.x + 0.01 && b.x + bw > a.x + 0.01 && a.y + ah > b.y + 0.01 && b.y + bh > a.y + 0.01;
  for (const room of plan.rooms) {
    expect(room.x).toBeGreaterThanOrEqual(0);
    expect(room.y).toBeGreaterThanOrEqual(0);
    expect(room.x + room.width).toBeLessThanOrEqual(plan.width + 0.01);
    expect(room.y + room.height).toBeLessThanOrEqual(plan.height + 0.01);
    for (const desk of room.desks) {
      expect(desk.x).toBeGreaterThanOrEqual(room.x - 0.01);
      expect(desk.y).toBeGreaterThan(room.y);
      expect(desk.x + plan.desk.width).toBeLessThanOrEqual(room.x + room.width + 0.01);
      expect(desk.y + plan.desk.height).toBeLessThanOrEqual(room.y + room.height + 0.01);
    }
  }
  expect(plan.rooms.some((a, i) => plan.rooms.slice(i + 1).some((b) => over(a, a.width, a.height, b, b.width, b.height)))).toBe(false);
  const desks = plan.rooms.flatMap((room) => room.desks);
  expect(desks.some((a, i) => desks.slice(i + 1).some((b) => over(a, plan.desk.width, plan.desk.height, b, plan.desk.width, plan.desk.height)))).toBe(false);
  for (const hall of plan.halls) for (const room of plan.rooms) expect(room.y + room.height <= hall + 0.01 || room.y >= hall + 64 - 0.01).toBe(true);
}

/** Everyone in the team has one desk, and every empty position has its own. */
function seatedOnce(model: OrgModel, team: OrgSeat, desks: readonly OrgSeat[]) {
  const here = [team, ...under(model, team.id)];
  const holders = desks.flatMap((each) => each.holder?.id ?? []);
  expect(new Set(holders).size).toBe(holders.length);
  expect(new Set(holders)).toEqual(new Set(here.flatMap((each) => each.holder?.id ?? [])));
  expect(desks.filter((each) => each.holder === null).map((each) => each.id).sort()).toEqual(here.filter((each) => each.holder === null).map((each) => each.id).sort());
}

const big = company([
  seat("0", null),
  ...Array.from({ length: 12 }, (_, i) => seat(`l${i}`, "0")),
  ...Array.from({ length: 137 }, (_, i) => seat(`s${i}`, i < 60 ? "l0" : `l${i % 9}`, i % 10 === 0 ? null : `h-s${i}`)),
]);
const flat = company([seat("0", null), ...Array.from({ length: 149 }, (_, i) => seat(`s${i}`, "0"))]);
const CASES: [string, OrgModel, string, ReadonlyMap<string, OrgLoad>][] = [
  ["the made-up company", COMPANY, "pos-1", loads(COMPANY_LIVE)],
  ["one team of it", COMPANY, "pos-3", loads(COMPANY_LIVE)],
  ["a team with nobody under it", COMPANY, "pos-24", loads(COMPANY_LIVE)],
  ["one position", company([seat("0", null)]), "0", NONE],
  ["one empty position", company([seat("0", null, null)]), "0", NONE],
  ["150 positions in teams", big, "0", NONE],
  ["150 positions under one", flat, "0", NONE],
];

describe("the office's floor", () => {
  test.each(CASES)("%s: everyone sits once, inside, and nothing overlaps", (_, model, id, load) => {
    const team = model.seats.find((each) => each.id === id)!;
    const rooms = roomsOf(model, team, id === topSeat(model)?.id, load);
    for (const width of WIDTHS)
      for (const plan of [planFloor(rooms, { width, height: 800 }), planColumn(rooms, width)]) {
        sound(plan, width);
        seatedOnce(model, team, plan.rooms.flatMap((room) => room.desks.map((desk) => desk.seat)));
        for (const d of wallPaths(plan)) expect(d).not.toMatch(/NaN/);
      }
  });

  test("it reflows: a narrower floor is a taller one", () => {
    const rooms = roomsOf(COMPANY, topSeat(COMPANY)!, true, loads(COMPANY_LIVE));
    expect(planFloor(rooms, { width: 640, height: 0 }).height).toBeGreaterThan(planFloor(rooms, { width: 1072, height: 0 }).height);
  });

  test("a small team in a big page stands squarer than it could, so it does not lie along the page in one line", () => {
    const rooms = roomsOf(COMPANY, COMPANY.seats.find((each) => each.id === "pos-3")!, false, loads(COMPANY_LIVE));
    const plan = planFloor(rooms, { width: 1080, height: 800 });
    expect(plan.width).toBeLessThan(800);
    expect(plan.height).toBeLessThanOrEqual(800);
  });

  test("only who has nothing waiting and is not at work is on a break", () => {
    const now = { ...loads(COMPANY_LIVE).get("quill")!, open: 0 };
    const roomOf = (load: OrgLoad) => {
      const rooms = roomsOf(COMPANY, topSeat(COMPANY)!, true, new Map([["quill", load]]));
      return rooms.find((room) => room.desks.some(({ seat }) => seat.holder?.id === "quill"))!;
    };
    expect(roomOf({ ...now, active: false }).rest).toBe(true);
    expect(roomOf({ ...now, active: true }).rest).toBe(false);
    expect(roomOf({ ...now, open: 1, active: false }).rest).toBe(false);
  });

  test("the front office is on the first row, however many share the floor", () => {
    const rooms = roomsOf(big, big.seats[0]!, true, NONE);
    for (const width of WIDTHS) expect(planFloor(rooms, { width, height: 800 }).rooms.find((room) => room.key === rooms[0]!.key)!.y).toBe(0);
  });

  test("nobody at all is an empty floor", () => expect(planFloor([], { width: 800, height: 600 }).rooms).toEqual([]));
});

describe("who sits where", () => {
  const rooms = roomsOf(COMPANY, topSeat(COMPANY)!, true, loads(COMPANY_LIVE));
  const at = (id: string) => rooms.find((room) => room.desks.some((desk) => desk.seat.id === id));

  test("a room for each team, the front office for the rest, and a break room for whoever has nothing waiting", () => {
    expect(rooms.map((room) => room.name)).toEqual(["Front office", "CFO", "CTO", "Product & Growth", "Break room"]);
    expect(at("pos-9")!.key).toBe("front");
    expect(at("pos-3")!.name).toBe("CTO");
    expect(at("pos-1")!.rest).toBe(true);
    expect(at("pos-3")!.waiting).toBe(33 + 15 + 23 + 31 + 18);
  });

  test("somebody with four positions is at the first of them, and the rest lead to that desk", () => {
    expect(at("pos-8")).toBeUndefined();
    const desks = deskOf(COMPANY, rooms);
    expect([desks.get("pos-3"), desks.get("pos-8"), desks.get("pos-16")]).toEqual(["pos-3", "pos-3", "pos-3"]);
  });

  test("a lead with another position beside it sits with their team", () => {
    const model = company([seat("0", null), seat("a", "0", "kim"), seat("b", "0", "kim"), seat("c", "b")]);
    expect(roomsOf(model, model.seats[0]!, true, NONE).map((room) => [room.key, ...room.desks.map((desk) => desk.seat.id)])).toEqual([["front", "0"], ["b", "b", "c"]]);
  });

  test("a loop in the notes neither hangs it nor seats anybody twice", () => {
    const model = company([seat("a", "b"), seat("b", "a")]);
    expect(roomsOf(model, model.seats[0]!, false, NONE).flatMap((room) => room.desks.map((desk) => desk.seat.id)).sort()).toEqual(["a", "b"]);
  });
});

describe("the mail between desks", () => {
  const desks = new Map([["a", "a"], ["b", "b"], ["b2", "b"]]);
  test("only the last day's, only between two desks here, each way once, and never more than a handful", () => {
    const mail = [
      { from: "a", to: "b", at: COMPANY_NOW - 1000 },
      { from: "a", to: "b2", at: COMPANY_NOW - 2000 },
      { from: "b", to: "b2", at: COMPANY_NOW - 500 },
      { from: null, to: "a", at: COMPANY_NOW - 500 },
      { from: "gone", to: "a", at: COMPANY_NOW - 500 },
      { from: "b", to: "a", at: COMPANY_NOW - 25 * 3_600_000 },
    ];
    expect(tripsOf(mail, desks, COMPANY_NOW)).toEqual([["a", "b"]]);
    const many = new Map(Array.from({ length: 40 }, (_, i) => [`${i}`, `${i}`]));
    expect(tripsOf(Array.from({ length: 39 }, (_, i) => ({ from: `${i}`, to: `${i + 1}`, at: COMPANY_NOW - i })), many, COMPANY_NOW).length).toBeLessThanOrEqual(6);
  });
  test("an envelope starts at one desk and lands on the other", () => {
    const way = flight([10, 200], [300, 80]);
    expect([way[0], way[way.length - 1]]).toEqual([[10, 200], [300, 80]]);
  });
});

test("the pile grows with what waits, to a height the desk can hold", () => {
  expect([0, 1, 5, 6, 33, 900].map((open) => pile("pos-3", open).length)).toEqual([0, 1, 1, 2, 7, 7]);
});
