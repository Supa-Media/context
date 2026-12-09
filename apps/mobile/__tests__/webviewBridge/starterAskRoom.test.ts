/**
 * @jest-environment jsdom
 */
/**
 * The Ask Tex starter's button on native's wide layout (A-P25).
 *
 * There the editor fills its region and scrolls itself, so a button drawn after
 * it sat at the bottom of the screen. Now the guest keeps room under the first
 * paragraph (`askSlot`), says where it is (`ask-slot`), and the host draws the
 * button over it. These pin the round trip: the room is asked for before the
 * guest is ready and still arrives, it sits under the first paragraph, its
 * position reaches the host, and taking it away says so.
 */
import { describe, expect, test } from "@jest/globals";
import { decodeCommand, writesDocument, acceptsCommand } from "../../features/console/files/webview/protocol";
import { connect } from "./fixtures";

const ASK = "---\nstarter: tex\n---\nAsk Tex anything about your notes.\n\nA second paragraph.\n";

describe("the askSlot command", () => {
  test("decodes a height or null, and refuses nonsense", () => {
    expect(decodeCommand({ name: "askSlot", height: 56 })).toEqual({ name: "askSlot", height: 56 });
    expect(decodeCommand({ name: "askSlot", height: null })).toEqual({ name: "askSlot", height: null });
    expect(decodeCommand({ name: "askSlot", height: -1 })).toBeNull();
    expect(decodeCommand({ name: "askSlot", height: Infinity })).toBeNull();
    expect(decodeCommand({ name: "askSlot", height: "56" })).toBeNull();
  });

  test("only draws, so a reader gets it too", () => {
    const command = { name: "askSlot", height: 56 } as const;
    expect(writesDocument(command)).toBe(false);
    expect(acceptsCommand(false, command)).toBe(true);
  });
});

describe("the room, host to guest and back", () => {
  test("asked for before ready, drawn under the first paragraph, and its place reported", () => {
    const boxes: ({ top: number; left: number } | null)[] = [];
    const wired = connect({ doc: ASK, editable: false }, { onAskSlot: (box) => boxes.push(box) });
    // Before the guest said ready: kept, and sent with the rest on ready.
    wired.host.setAskSlot(56);
    wired.flush();
    wired.flush();

    const room = wired.view.dom.querySelector(".cm-lp-starter-ask-slot");
    expect(room).not.toBeNull();
    expect((room?.firstElementChild as HTMLElement | null)?.style.height).toBe("56px");
    // Under the first paragraph, before the second.
    const before = room?.previousElementSibling?.textContent ?? "";
    expect(before).toContain("Ask Tex anything");
    const second = [...wired.view.dom.querySelectorAll(".cm-line")].find((line) =>
      (line.textContent ?? "").includes("A second paragraph"),
    );
    expect(second).toBeDefined();
    expect(room!.compareDocumentPosition(second!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The writing is not touched.
    expect(wired.view.state.doc.toString()).toBe(ASK);

    expect(boxes.at(-1)).toEqual({ top: expect.any(Number), left: expect.any(Number) });

    wired.host.setAskSlot(null);
    wired.flush();
    wired.flush();
    expect(wired.view.dom.querySelector(".cm-lp-starter-ask-slot")).toBeNull();
    expect(boxes.at(-1)).toBeNull();
    wired.destroy();
  });

  test("a new height resizes the same room", () => {
    const wired = connect({ doc: ASK, editable: true });
    wired.host.setAskSlot(56);
    wired.flush();
    wired.host.setAskSlot(64);
    wired.flush();
    const rooms = wired.view.dom.querySelectorAll(".cm-lp-starter-ask-slot");
    expect(rooms).toHaveLength(1);
    expect((rooms[0]?.firstElementChild as HTMLElement | null)?.style.height).toBe("64px");
    wired.destroy();
  });

  test("an unusable box from the web view is dropped", () => {
    const boxes: unknown[] = [];
    const wired = connect({ doc: ASK, editable: false }, { onAskSlot: (box) => boxes.push(box) });
    wired.fromWebView(JSON.stringify({ v: 1, type: "ask-slot", box: { top: Infinity, left: 0 } }));
    wired.fromWebView(JSON.stringify({ v: 1, type: "ask-slot", box: "here" }));
    expect(boxes).toEqual([]);
    wired.destroy();
  });
});
