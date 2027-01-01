/**
 * Pictures, PDFs and other files of a workspace on a Mac, through the same actions the cloud answers.
 * `__tests__/support/fakeMac.ts` says how to run this file against the real engine.
 */
import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { deviceActions, type DeviceActions } from "../features/console/files/device/deviceActions";
import { deviceBytes } from "../features/console/files/device/deviceBytes";
import { openedAsFile } from "../features/console/files/device/openDeviceFile";
import { bytesFromBase64 } from "../features/console/files/imageBytes";
import { saveFile } from "../features/console/files/saveFile";
import { fakeMac, type FakeMac } from "./support/fakeMac";

jest.mock("../features/console/files/saveFile", () => ({ saveFile: jest.fn(() => true) }));

let mac: FakeMac;
let actions: DeviceActions;
const ask = async <T,>(command: Record<string, unknown>): Promise<T> => {
  const reply = await mac.localNotes("w1", command);
  if (reply.ok !== true) throw new Error(String(reply.status));
  return reply.value as T;
};
const film = (length: number) => Uint8Array.from({ length }, (_, n) => (n * 31 + (n >> 13)) % 256).buffer;
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 255]).buffer;
const store = (bytes: ArrayBuffer, contentType = "image/png") => actions.storeNoteImageAction({ workspaceId: "w1" as never, bytes, contentType });
const place = (name: string, bytes: ArrayBuffer) => deviceBytes(ask).keep<{ id: string }>(bytes, { name });

beforeEach(() => {
  jest.mocked(saveFile).mockClear();
  mac = fakeMac();
  actions = deviceActions("w1", mac.localNotes, () => {});
});

describe("pictures in notes", () => {
  test("a pasted picture is kept under the cloud's own name for it, and drawn from the computer", async () => {
    const { leaf } = await store(PNG);
    expect(leaf).toMatch(/^paste-[0-9a-f]{16}\.png$/);
    expect(await store(PNG)).toEqual({ leaf });
    for (const target of [leaf, `.context/assets/images/${leaf}`]) {
      const src = await actions.readNoteImage("w1" as never, "a.md", target);
      expect(src).toMatch(/^data:image\/png;base64,/);
      expect(bytesFromBase64(src!.split(",")[1]!)).toEqual(PNG);
    }
    expect(await actions.loadNoteIcon!("a.md", leaf)).toMatch(/^data:image\/png/);
    const out = await actions.exportImageReader("w1" as never)("a.md", leaf);
    expect([out?.type, out?.size]).toEqual(["image/png", PNG.byteLength]);
  });

  test("one bigger than a piece crosses whole, each piece inside what the relay takes", async () => {
    const bytes = film(1_300_000);
    const { leaf } = await store(bytes);
    const src = await actions.readNoteImage("w1" as never, "a.md", leaf);
    expect(Buffer.from(src!.split(",")[1]!, "base64").equals(Buffer.from(bytes))).toBe(true);
    const sent = mac.asked.filter(({ command }) => String(command.op).startsWith("file_"));
    expect(sent.filter(({ command }) => command.op === "file_piece")).toHaveLength(3);
    expect(Math.max(...sent.map(({ command }) => JSON.stringify(command).length))).toBeLessThan(1_000_000);
  });

  test("what is not a picture, or is too big, is refused in words, and one that is missing is only not drawn", async () => {
    await expect(store(PNG, "image/svg+xml")).rejects.toMatchObject({ data: { message: "That isn't a picture Context can keep." } });
    await expect(store(film(5_000_001))).rejects.toMatchObject({ data: { code: "CONTENT_TOO_LARGE" } });
    expect(mac.asked).toEqual([]);
    expect(await actions.readNoteImage("w1" as never, "a.md", "paste-0123456789abcdef.png")).toBeNull();
    // An older Mac app does not know the question.
    mac.refuseWith(400);
    expect(await actions.readNoteImage("w1" as never, "a.md", "paste-0123456789abcdef.png")).toBeNull();
    await expect(store(PNG)).rejects.toMatchObject({ data: { code: "PATH_INVALID" } });
  });

  test("bytes that came bent are never drawn", async () => {
    const { leaf } = await store(PNG);
    const honest = mac.localNotes;
    const bent = deviceActions("w1", async (workspace, command) => {
      const reply = await honest(workspace, command);
      if (reply.ok === true && (command as { op: string }).op === "file_read") (reply.value as { data: string }).data = Buffer.from([1, 2, 3, 4, 5, 6]).toString("base64");
      return reply;
    }, () => {});
    expect(await bent.readNoteImage("w1" as never, "a.md", leaf)).toBeNull();
  });
});

describe("files in folders", () => {
  test("a file is listed, moved, copied, duplicated and thrown away like a note", async () => {
    await place("plan.pdf", film(900_000));
    await actions.createDirectory({ workspaceId: "w1" as never, path: "docs" });
    await actions.moveEntry({ workspaceId: "w1" as never, from: "plan.pdf", to: "docs/plan.pdf" });
    await actions.copyEntry({ workspaceId: "w1" as never, from: "docs", to: "again" });
    await actions.duplicateEntry({ workspaceId: "w1" as never, path: "docs/plan.pdf" });
    await actions.trashEntry({ workspaceId: "w1" as never, path: "docs/plan.pdf" });
    const names = async (path: string) => (await actions.listFiles({ workspaceId: "w1" as never, path })).entries.map(({ name, kind }) => `${kind} ${name}`);
    expect(await names("again")).toEqual(["file plan.pdf"]);
    expect(await names("docs")).toHaveLength(1);
    expect(await names("trash")).toEqual(["file plan.pdf"]);
    await expect(actions.moveEntry({ workspaceId: "w1" as never, from: "again/plan.pdf", to: "trash/plan.pdf" }))
      .rejects.toMatchObject({ data: { code: "DESTINATION_EXISTS" } });
  });

  test("a press opens a PDF as itself and leaves the note alone; a note is the editor's", async () => {
    const pdf = film(700_000);
    await place("plan.pdf", pdf);
    const listings = { "": await actions.listFiles({ workspaceId: "w1" as never, path: "" }) };
    const said = await new Promise((resolve) => {
      expect(openedAsFile(actions.openFile, listings, "plan.pdf", (words, kind) => resolve([words, kind]))).toBe(true);
    });
    expect(said).toEqual(["plan.pdf is in your downloads.", "done"]);
    const [name, bytes, type] = jest.mocked(saveFile).mock.calls[0]!;
    expect([name, type, Buffer.from(bytes).equals(Buffer.from(pdf))]).toEqual(["plan.pdf", "application/pdf", true]);
    for (const path of ["a.md", "sums.csv", "not-listed.pdf"]) expect(openedAsFile(actions.openFile, listings, path, () => {})).toBe(false);
    expect(openedAsFile(undefined, listings, "plan.pdf", () => {})).toBe(false);
    jest.mocked(saveFile).mockReturnValueOnce(false);
    expect(await actions.openFile!("plan.pdf")).toBe("Open plan.pdf on a computer.");
  });
});

test("a form is answered through the gateway's form tools, and their refusal is what the person reads", async () => {
  const asked: Record<string, unknown>[] = [];
  let said = { ok: true, text: "submitted: r-00000001" };
  const forms = deviceActions("w1", async (_workspace, command) => {
    asked.push(command);
    return { ok: true, value: said };
  }, () => {});
  const at = { workspaceId: "w1" as never, path: "poll.md", formId: "poll" };
  const values = [{ field: "what", value: "soup" }];
  await forms.submitFormAction({ ...at, values });
  await forms.updateSubmissionAction({ ...at, responseId: "r-00000001", values });
  await forms.voteFormAction({ ...at, responseId: "r-00000001", vote: "none" });
  said = { ok: false, text: "permission denied: that answer is somebody else's" };
  await expect(forms.retractSubmissionAction({ ...at, responseId: "r-00000001" })).rejects.toMatchObject({ data: { message: said.text } });
  expect(asked.map(({ op, action }) => [op, action])).toEqual([["form", "submit"], ["form", "update"], ["form", "vote"], ["form", "retract"]]);
  expect(asked[2]).toMatchObject({ args: { path: "poll.md", form_id: "poll", response_id: "r-00000001", vote: "none" } });
});
