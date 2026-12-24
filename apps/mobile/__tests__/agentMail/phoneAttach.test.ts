/**
 * @jest-environment jsdom
 */

/**
 * Attaching in the phone app (SUPA-388), over the native halves by their own paths: `pickFiles.ts`, not its web twin.
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted:
 *  1. the `uri` body dropped from `liveFiles` → "is what is sent, as its own type";
 *  2. the `FileReader` way dropped from `drawable` → "is drawn where it is; a picture is drawn from a blob that can't hand over its bytes";
 *  3. the 5 MB line dropped from `takeFiles` → "a picture over what the store takes is named, and the rest join";
 *  4. `attach` dropped from the new mail's box in `MailApp` → "a new mail and a reply both offer Photos and Files".
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockPhotos = jest.fn<(options: Record<string, unknown>) => Promise<unknown>>();
const mockDocuments = jest.fn<(options: Record<string, unknown>) => Promise<unknown>>();
jest.mock("../../features/console/agentMail/parts/pickFiles", () => jest.requireActual("../../features/console/agentMail/parts/pickFiles.ts"));
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../features/console/agentMail/MailApp";
import { takeFiles, type FilesPort, type Held, type OnPhone } from "../../features/console/agentMail/data/attachments";
import { fakeMail, type FakeMail } from "../../features/console/agentMail/fake/api";
import { fakeFiles } from "../../features/console/agentMail/fake/files";
import { FAKE_THREADS } from "../../features/console/agentMail/fake/mail";
import { fakePorts } from "../../features/console/agentMail/fake/ports";
import { liveFiles } from "../../features/console/agentMail/live/liveFiles";
import { drawable } from "../../features/console/agentMail/parts/drawable";
import { MENU_GONE_MS, PICKERS } from "../../features/console/agentMail/parts/pickFiles.ts";
import { ThemeProvider } from "../../features/design/theme";

const SHOT = { uri: "file:///cache/shot.png", fileName: "IMG_0042.PNG", mimeType: "image/png", fileSize: 1_200_000 };
const picture = (over: Partial<OnPhone> = {}): OnPhone => ({ uri: SHOT.uri, name: "IMG_0042.PNG", type: "image/png", size: 1_200_000, ...over });

let root: Root;
let host: HTMLElement;
const all = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const find = (id: string) => all(id)[0] ?? null;
const settle = (ms = 5) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
async function press(target: HTMLElement | null | undefined) {
  if (target == null) throw new Error("nothing to press");
  await act(async () => void target.click());
  await settle();
}
const row = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((each) => each.textContent === label);

/** Agent Mail as wide as a phone. */
async function show(files: FilesPort = fakeFiles()): Promise<FakeMail> {
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 390 });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 844 });
  act(() => void window.dispatchEvent(new Event("resize")));
  const mail = fakeMail({ threads: FAKE_THREADS });
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports: fakePorts(mail, { files }), onBack: () => {} }))));
  await settle();
  return mail;
}
async function openReply(files?: FilesPort) {
  const mail = await show(files);
  await press(document.querySelector<HTMLElement>('[data-testid^="agent-mail-chat-"]'));
  const topic = document.querySelector<HTMLElement>('[data-testid^="agent-mail-topic-"]');
  if (topic !== null) await press(topic);
  return mail;
}
async function choose(label: string) {
  await press(find("agent-mail-attach"));
  await press(row(label));
  await settle(MENU_GONE_MS + 20);
}

beforeEach(() => {
  Object.assign(PICKERS, { photos: async () => mockPhotos, files: async () => mockDocuments });
  mockPhotos.mockReset().mockResolvedValue({ canceled: false, assets: [SHOT] });
  mockDocuments.mockReset().mockResolvedValue({ canceled: false, assets: [{ uri: "file:///cache/plan.pdf", name: "plan.pdf", mimeType: "application/pdf", size: 900 }] });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("the attach key in the phone app", () => {
  test("a photo and a file from the phone go with a reply", async () => {
    const files = fakeFiles();
    const mail = await openReply(files);
    await choose("Photos");
    await choose("Files");
    expect(all("agent-mail-attached").map((each) => each.textContent)).toEqual(["IMG_0042.PNG", "plan.pdf"]);
    expect(files.stored.map((each) => each.type)).toEqual(["image/png", "application/pdf"]);
    await press(find("agent-mail-send"));
    const sent = mail.threads.flatMap((each) => each.messages.map((message) => message.text));
    expect(sent).toContain(`![[${files.stored[0]!.leaf}|IMG_0042.PNG]]\n![[${files.stored[1]!.leaf}|plan.pdf]]`);
  });
  test("a new mail and a reply both offer Photos and Files", async () => {
    await show();
    await press(document.querySelector<HTMLElement>('[data-testid^="agent-mail-chat-"]'));
    const offered = async () => {
      await press(find("agent-mail-attach"));
      const rows = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((each) => each.textContent);
      await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
      await settle();
      return rows;
    };
    expect(find("agent-mail-subject")).not.toBeNull();
    expect(await offered()).toEqual(["Photos", "Files"]);
    await press(document.querySelector<HTMLElement>('[data-testid^="agent-mail-topic-"]'));
    expect(find("agent-mail-subject")).toBeNull();
    expect(await offered()).toEqual(["Photos", "Files"]);
  });
  test("the photo picker takes no more than the message has room for", async () => {
    await openReply();
    await choose("Photos");
    await choose("Photos");
    expect(mockPhotos.mock.calls.map(([options]) => options.selectionLimit)).toEqual([10, 9]);
  });
  test("choosing nothing changes nothing, and a picker that fails says so", async () => {
    await openReply();
    mockPhotos.mockResolvedValue({ canceled: true, assets: null });
    await choose("Photos");
    expect(find("agent-mail-shelf")).toBeNull();
    expect(find("agent-mail-say")).toBeNull();
    mockPhotos.mockRejectedValue(new Error("no picker"));
    await choose("Photos");
    expect(find("agent-mail-say")!.textContent).toBe("That didn’t open. Try again.");
  });
});

describe("the phone's own copy", () => {
  const answer = () => ({ status: 200, json: async () => ({ ok: true, leaf: "upload-0a1b2c3d4e5f6071.png" }) }) as unknown as Response;
  test("is what is sent, as its own type", async () => {
    const asked: { body: unknown; type: string }[] = [];
    const files = liveFiles({ url: "https://gateway.test/files/attachment", token: async () => "t", fetchImpl: (async (_url: string, init: { body: unknown; headers: Record<string, string> }) => (asked.push({ body: init.body, type: init.headers["content-type"]! }), answer())) as unknown as typeof fetch });
    const { files: taken } = takeFiles([picture()], 0, files);
    await taken[0]!.settled;
    expect(asked).toEqual([{ body: { uri: SHOT.uri }, type: "image/png" }]);
    expect(taken[0]!.preview).toBe(SHOT.uri);
  });
  test("a picture over what the store takes is named, and the rest join", () => {
    const taken = takeFiles([picture({ size: 5_000_001 }), picture({ name: "" })], 0, fakeFiles());
    expect(taken.say).toBe("IMG_0042.PNG is over 5 MB. Crop it and try again.");
    expect(taken.files.map((each) => each.name)).toEqual(["Picture"]);
  });
  test("is drawn where it is; a picture is drawn from a blob that can't hand over its bytes", async () => {
    expect(await drawable(picture())).toBe(SHOT.uri);
    // React Native's blob has no `arrayBuffer`.
    const bare = new Blob(["x"], { type: "image/png" });
    Object.defineProperty(bare, "arrayBuffer", { value: undefined });
    expect(await drawable(bare as Held)).toBe("data:image/png;base64,eA==");
  });
});
