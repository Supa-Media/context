import { describe, expect, it } from "vitest";
import { setFileInput } from "./upload";

/** A document whose CDP session answers for one file box, or none. */
function fakeSend({ present = true } = {}) {
  const sent: Array<{ method: string; params?: Record<string, unknown> }> = [];
  const send = (async (method: string, params?: Record<string, unknown>) => {
    sent.push({ method, params });
    if (method === "Runtime.evaluate") return present ? { result: { type: "object", subtype: "node", objectId: "box-1" } } : { result: { type: "object", subtype: "null" } };
    return {};
  }) as <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>;
  return { send, sent };
}

describe("setFileInput", () => {
  it("has the browser set its copy of the file on the box", async () => {
    const { send, sent } = fakeSend();
    expect(await setFileInput(send, '[data-tex-file-box="abc12345"]', ["/tmp/.uploads/receipt.pdf"], null)).toBe(true);
    expect(sent).toEqual([
      { method: "Runtime.evaluate", params: { expression: `document.querySelector("[data-tex-file-box=\\"abc12345\\"]")` } },
      { method: "DOM.setFileInputFiles", params: { files: ["/tmp/.uploads/receipt.pdf"], objectId: "box-1" } },
    ]);
  });

  it("finds the box in a same-site frame's own world", async () => {
    const { send, sent } = fakeSend();
    await setFileInput(send, '[data-tex-file-box="abc12345"]', ["/tmp/.uploads/receipt.pdf"], 7);
    expect(sent[0]!.params).toMatchObject({ contextId: 7 });
  });

  it("sets nothing when the box is gone", async () => {
    const { send, sent } = fakeSend({ present: false });
    expect(await setFileInput(send, '[data-tex-file-box="abc12345"]', ["/tmp/.uploads/receipt.pdf"], null)).toBe(false);
    expect(sent.some((s) => s.method === "DOM.setFileInputFiles")).toBe(false);
  });
});
