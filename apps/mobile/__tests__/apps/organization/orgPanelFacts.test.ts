/**
 * The office's side panel draws what the office already read before the chart answers (Dev2, Dec 16: "clicking on a
 * person looks crazy, and then it loads"): a person by `@handle`, never their account id; their seats' obligations
 * summed; the bots that assist them. Fake names only.
 *
 * SABOTAGE: return `holder.handle` for a person in `holderName` and "a person is their handle" fails; drop the
 * `assists` check in `knownHolder` and "the assistant is found" fails.
 */
import { expect, test } from "@jest/globals";
import type { OrgLiveSnapshot } from "../../../../../packages/organization/screens/office/officeModel";
import { botFolderOf, knownHolder } from "../../../../../packages/organization/screens/page/orgPanelFacts";

const owed = (open: number, overdue = 0, closed7d?: number) => ({ open, working: 0, waiting: open, overdue, ...(closed7d === undefined ? {} : { closed7d }) });
const snapshot: OrgLiveSnapshot = {
  at: 0,
  mail: [],
  positions: [
    { id: "pos-1", title: "Company lead", areas: [], parent: null, holder: { handle: "acct-ada", kind: "human" }, obligations: owed(2, 1) },
    { id: "pos-2", title: "CTO", areas: [], parent: "pos-1", holder: { handle: "acct-ada", kind: "human" }, obligations: owed(1) },
    { id: "pos-3", title: "Exec assistant to @ada", areas: [], parent: "pos-1", holder: { handle: "ledger", kind: "bot", status: "online", name: "Ledger" }, obligations: owed(9, 0, 4), assists: ["pos-1"] },
    { id: "pos-4", title: "Builder", areas: [], parent: "pos-2", holder: { handle: "anvil", kind: "bot", status: "offline" }, obligations: owed(3) },
  ],
};
const people = new Map([["acct-ada", "@ada"]]);

test("a person is their handle, with their seats' obligations summed and their assistant", () => {
  const ada = knownHolder(snapshot, people, { kind: "actor", id: "acct-ada" });
  expect(ada).toMatchObject({ name: "@ada", kind: "human", open: 3, overdue: 1, closed7d: null });
  expect(ada?.seats.map((s) => s.id)).toEqual(["pos-1", "pos-2"]);
  expect(ada?.assistants).toEqual([{ id: "ledger", name: "Ledger" }]);
});

test("a seat press finds its holder; a bot with no card name is its folder name in words", () => {
  expect(knownHolder(snapshot, people, { kind: "position", id: "pos-3" })).toMatchObject({ name: "Ledger", kind: "bot", closed7d: 4 });
  expect(knownHolder(snapshot, people, { kind: "actor", id: "@anvil" })).toMatchObject({ name: "Anvil", kind: "bot", open: 3 });
});

test("nothing is known before the office has read, or for a vacant seat", () => {
  expect(knownHolder(null, people, { kind: "actor", id: "acct-ada" })).toBeNull();
  expect(knownHolder(snapshot, people, { kind: "position", id: "pos-9" })).toBeNull();
});

test("a bot's folder is its card's folder", () => {
  expect(botFolderOf("bots/acme/helper/about.md")).toBe("bots/acme/helper");
  expect(botFolderOf(undefined)).toBeNull();
  expect(botFolderOf("about.md")).toBeNull();
});
