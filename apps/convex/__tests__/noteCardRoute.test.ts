import { describe, expect, it, vi } from "vitest";
import { agentTextsNoteCardHandler } from "../functions/lib/gatewayRoutes/noteCard";
import { CARD_SUBTITLE_TEXTED, CARD_SUBTITLES, cardElement } from "../functions/lib/cardArt";

function ctxRendering(bytes: ArrayBuffer | Error) {
  const runAction = vi.fn(async () => {
    if (bytes instanceof Error) throw bytes;
    return bytes;
  });
  return { ctx: { runAction } as never, runAction };
}

describe("POST /agent-texts/note-card", () => {
  it("draws the note's name and workspace with the texted line, and hands back the PNG", async () => {
    const { ctx, runAction } = ctxRendering(new Uint8Array([137, 80, 78, 71]).buffer);
    const response = await agentTextsNoteCardHandler(ctx, { title: "Launch plan", slug: "nora" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ png: btoa(String.fromCharCode(137, 80, 78, 71)) });
    expect(runAction).toHaveBeenCalledWith(expect.anything(), {
      title: "Launch plan",
      handle: "@nora",
      kind: "note",
      subtitle: CARD_SUBTITLE_TEXTED,
    });
  });

  it.each([
    [{ title: "", slug: "nora" }, "no name"],
    [{ title: "Plan", slug: "Not A Slug" }, "a malformed workspace"],
    [{ title: "Plan", slug: "../x" }, "a path for a workspace"],
    [{ title: "計画", slug: "nora" }, "a name the font cannot draw"],
    [{ slug: "nora" }, "no title at all"],
  ] as [Record<string, unknown>, string][])("refuses %j (%s) without rendering", async (body) => {
    const { ctx, runAction } = ctxRendering(new ArrayBuffer(1));
    const response = await agentTextsNoteCardHandler(ctx, body);
    expect(response.status).toBe(404);
    expect(runAction).not.toHaveBeenCalled();
  });

  it("answers 404 when the renderer fails, so the link still goes alone", async () => {
    const { ctx } = ctxRendering(new Error("no wasm"));
    expect((await agentTextsNoteCardHandler(ctx, { title: "Plan", slug: "nora" })).status).toBe(404);
  });
});

describe("the texted card's line", () => {
  it("replaces the share line only when asked", () => {
    const shared = JSON.stringify(cardElement({ title: "Plan", handle: "@nora", kind: "note", children: [] }));
    const texted = JSON.stringify(cardElement({ title: "Plan", handle: "@nora", kind: "note", children: [], subtitle: CARD_SUBTITLE_TEXTED }));
    expect(shared).toContain(CARD_SUBTITLES.note);
    expect(texted).toContain(CARD_SUBTITLE_TEXTED);
    expect(texted).not.toContain(CARD_SUBTITLES.note);
  });
});
