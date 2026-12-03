/**
 * @jest-environment jsdom
 */

/**
 * An embedded CSV in the iOS editor: the guest asks for the file with
 * `sheet-load`, the host answers from the same source a list reads, and only
 * for a `.csv` path. An older host that never says `readable` leaves the
 * embed as its text rather than a table that says "Loading…" forever.
 */

import { afterEach, beforeAll, describe, expect, jest, test } from "@jest/globals";
import { hostExtras } from "../../features/console/files/webview/host/extras";
import { PROTOCOL_VERSION, type ToGuest, type WireListSource } from "../../features/console/files/webview/protocol";
import { connect, type Wired } from "./fixtures";

const NOTE = ["# Budget", "", "![[data/budget.csv]]", "", "The end.", ""].join("\n");
const CSV = "name,amount\nrent,1200\nfood,300\n";
const NO_NOTES: WireListSource = { complete: true, notes: [] };

let wired: Wired | null = null;
afterEach(() => {
  wired?.destroy();
  wired = null;
  document.body.replaceChildren();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("an embedded CSV in the iOS editor", () => {
  beforeAll(() => {
    Range.prototype.getClientRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect = () =>
      ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  });

  test("a host that cannot read files leaves the embed as its text", async () => {
    wired = connect({ doc: NOTE, editable: false }, { onLoadList: async () => NO_NOTES });
    wired.host.setLists(true, false);
    await settle();
    expect(wired.view.contentDOM.querySelector(".cm-lp-csv")).toBeNull();
    expect(wired.view.contentDOM.textContent).toContain("![[data/budget.csv]]");
  });

  test("with one, the table is drawn from the text the host hands across", async () => {
    const read = jest.fn(async (path: string) => (path === "data/budget.csv" ? { text: CSV, encrypted: false } : null));
    wired = connect({ doc: NOTE, editable: false }, { onLoadList: async () => NO_NOTES, onReadSheet: read });
    wired.host.setLists(true, false, true);
    await settle();
    await settle();
    expect(read).toHaveBeenCalledWith("data/budget.csv");
    const cells = [...wired.view.contentDOM.querySelectorAll(".cm-lp-csv td")].map((cell) => cell.textContent);
    expect(cells).toEqual(["rent", "1200", "food", "300"]);
  });
});

describe("the host's half", () => {
  test("only a .csv path is read, only where reading was offered, and every request is answered", async () => {
    const replies: ToGuest[] = [];
    const read = jest.fn(async () => ({ text: CSV, encrypted: false }));
    const extras = hostExtras(() => {}, { onReadSheet: read });
    const reply = (message: ToGuest) => replies.push(message);

    extras.receive({ v: PROTOCOL_VERSION, type: "sheet-load", token: "c1", path: "data/budget.csv" }, reply);
    extras.setLists(true, false, true);
    extras.receive({ v: PROTOCOL_VERSION, type: "sheet-load", token: "c2", path: "notes/private.md" }, reply);
    extras.receive({ v: PROTOCOL_VERSION, type: "sheet-load", token: "c3", path: "data/budget.csv" }, reply);
    await settle();

    expect(read).toHaveBeenCalledTimes(1);
    expect(replies).toEqual([
      { v: PROTOCOL_VERSION, type: "sheet-loaded", token: "c1", text: null, encrypted: false },
      { v: PROTOCOL_VERSION, type: "sheet-loaded", token: "c2", text: null, encrypted: false },
      { v: PROTOCOL_VERSION, type: "sheet-loaded", token: "c3", text: CSV, encrypted: false },
    ]);
  });
});
