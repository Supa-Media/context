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
 *  3. the 40 MB line dropped from `takeFiles` → "a picture too big to hold is named, and the rest join";
 *  4. `attach` dropped from the new mail's box in `MailApp` → "a new mail and a reply both offer Photos and Files";
 *  5. `makeSmaller` dropped from `Upload.send` → "a big photo is made smaller, and the smaller one is sent";
 *  6. `putBack` dropped from `PictureShrinker` → "a box put away hands its picture to the next one";
 *  7. the one-line hold put back on the failed words, and the plain link on Try again → "words for a failed upload are read whole, over a Try again a thumb can press";
 *  8. every file sent at once, and a finished one keeping its place, in `liveFiles` → "goes two at a time, so ten on a weak signal don't all run out of time together";
 *  9. `keyboardShouldPersistTaps` dropped from `Shelf` → "the first press on Try again or Remove counts with the keyboard up";
 * 10. the menu given no anchor, and the keyboard not waited for, in `AttachKey` → "the menu opens from the key, once the keyboard is out of the way";
 * 11. `preferredAssetRepresentationMode` dropped from `pickFiles` → "a photo is asked for as a JPEG, which every reader can draw";
 * 12. a removed file not refused when its turn comes, in `liveFiles` → "one removed while it waits is never sent";
 * 13. a started one left running on removal, in `liveFiles` → "one removed while it goes up is stopped, and the next takes its place";
 * 14. the line applied to a browser's files → "a browser's files all go at once, as they did".
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Keyboard } from "react-native";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockPhotos = jest.fn<(options: Record<string, unknown>) => Promise<unknown>>();
const mockDocuments = jest.fn<(options: Record<string, unknown>) => Promise<unknown>>();
jest.mock("../../../../packages/mail/screens/app/parts/pickFiles", () => jest.requireActual("../../../../packages/mail/screens/app/parts/pickFiles.ts"));
jest.mock("../../../../packages/mail/screens/app/parts/PictureShrinker", () => jest.requireActual("../../../../packages/mail/screens/app/parts/PictureShrinker.tsx"));
/** The hidden page: what it was given, and its props, for the test to answer as it. */
const mockPages: { props: Record<string, (event?: unknown) => void>; given: string[] }[] = [];
jest.mock("react-native-webview", () => {
  const React = jest.requireActual("react") as typeof import("react");
  return {
    WebView: React.forwardRef(function Page(props: Record<string, never>, ref: React.Ref<unknown>) {
      const page = React.useRef<(typeof mockPages)[number] | null>(null);
      if (page.current === null) mockPages.push((page.current = { props, given: [] }));
      page.current.props = props;
      React.useImperativeHandle(ref, () => ({ injectJavaScript: (code: string) => void page.current!.given.push(code) }));
      return null;
    }),
  };
});
const mockWritten: { uri: string; bytes: Uint8Array }[] = [];
jest.mock("expo-file-system", () => ({
  Paths: { cache: "file:///cache" },
  File: class {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join("/");
    }
    create() {}
    base64 = async () => "QklH";
    write(bytes: Uint8Array) {
      mockWritten.push({ uri: this.uri, bytes });
    }
  },
}));
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { takeFiles, type FilesPort, type Held, type OnPhone } from "../../../../packages/mail/screens/app/data/attachments";
import { fakeMail, type FakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { fakeFiles } from "../../../../packages/mail/screens/app/fake/files";
import { FAKE_THREADS } from "../../../../packages/mail/screens/app/fake/mail";
import { fakePorts } from "../../../../packages/mail/screens/app/fake/ports";
import { liveFiles } from "../../../../packages/mail/screens/app/live/liveFiles";
import { drawable } from "../../../../packages/mail/screens/app/parts/drawable";
import { native } from "../../features/console/appHosts/mail/pictures";
import { MENU_GONE_MS } from "../../../../packages/mail/screens/app/parts/pickFiles.ts";
import { Shelf } from "../../../../packages/mail/screens/app/parts/Shelf";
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
const parents = (of: HTMLElement): HTMLElement[] => (of.parentElement === null ? [] : [of.parentElement, ...parents(of.parentElement)]);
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
  Object.assign(native, {
    photos: async () => ({ launchImageLibraryAsync: mockPhotos }),
    files: async () => ({ getDocumentAsync: mockDocuments }),
    page: async () => jest.requireMock("react-native-webview"),
    storage: async () => jest.requireMock("expo-file-system"),
  });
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
  test("a photo is asked for as a JPEG, which every reader can draw", async () => {
    await openReply();
    await choose("Photos");
    expect(mockPhotos.mock.calls[0]![0].preferredAssetRepresentationMode).toBe("compatible");
  });
  test("the menu opens from the key, once the keyboard is out of the way", async () => {
    await openReply();
    let hidden = () => {};
    const up = jest.spyOn(Keyboard, "isVisible").mockReturnValue(true);
    const heard = jest.spyOn(Keyboard, "addListener").mockImplementation(((_: string, told: () => void) => ((hidden = told), { remove: () => {} })) as never);
    const away = jest.spyOn(Keyboard, "dismiss").mockImplementation(() => {});
    const key = find("agent-mail-attach")!;
    key.parentElement!.getBoundingClientRect = () => ({ left: 20, top: 500, width: 44, height: 44 }) as DOMRect;
    await press(key);
    expect(away).toHaveBeenCalled();
    expect(row("Photos")).toBeUndefined();
    // The box drops as the keyboard goes.
    key.parentElement!.getBoundingClientRect = () => ({ left: 20, top: 760, width: 44, height: 44 }) as DOMRect;
    hidden();
    await settle(40);
    const menu = row("Photos")!.closest<HTMLElement>('[role="menu"]')!;
    const placed = [menu, ...parents(menu)].map((each) => getComputedStyle(each)).find((style) => style.left === "20px")!;
    expect(parseFloat(placed.top)).toBeGreaterThan(500);
    [up, heard, away].forEach((spy) => spy.mockRestore());
  });
  test("words for a failed upload are read whole, over a Try again a thumb can press", async () => {
    const good = fakeFiles();
    let refuse = true;
    await openReply({ ...good, store: async (...given) => (refuse ? { ok: false, problem: "Didn’t upload. Check your connection." } : await good.store(...given)) });
    await choose("Files");
    const words = [...find("agent-mail-attached")!.querySelectorAll<HTMLElement>("*")].find((each) => each.children.length === 0 && each.textContent === "Didn’t upload. Check your connection.")!;
    expect(getComputedStyle(words).whiteSpace).not.toBe("nowrap");
    const again = find("agent-mail-attached-retry")!;
    expect(getComputedStyle(again).minHeight).toBe("44px");
    // Under the words, not beside them.
    expect(again.parentElement!.contains(words)).toBe(false);
    refuse = false;
    await press(again);
    expect(find("agent-mail-attached-retry")).toBeNull();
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
  test("goes two at a time, so ten on a weak signal don't all run out of time together", async () => {
    const line: { uri: string; end: (went: boolean) => void }[] = [];
    const fetchImpl = ((_url: string, init: { body: { uri: string } }) =>
      new Promise((done, drop) => line.push({ uri: init.body.uri, end: (went) => (went ? done({ status: 200, json: async () => ({ ok: true, leaf: init.body.uri }) }) : drop(new Error("dropped"))) }))) as unknown as typeof fetch;
    const files = liveFiles({ url: "https://gateway.test/files/attachment", token: async () => "t", fetchImpl });
    const sent = ["a", "b", "c", "d"].map((uri) => files.store({ uri, name: uri, type: "image/jpeg", size: 1 }, "image/jpeg"));
    await settle();
    expect(line.map(({ uri }) => uri)).toEqual(["a", "b"]);
    // One that drops gives up its place like one that went.
    line[0]!.end(false);
    await settle();
    expect(line.map(({ uri }) => uri)).toEqual(["a", "b", "c"]);
    line[1]!.end(true);
    await settle();
    line[2]!.end(true);
    line[3]!.end(true);
    expect((await Promise.all(sent)).map(({ ok }) => ok)).toEqual([false, true, true, true]);
  });
  /** Uploads held open until `end`, the way `fetch` holds them: aborting one rejects it. */
  function heldOpen() {
    const line: { name: string; stopped: boolean; end: () => void }[] = [];
    const fetchImpl = ((_url: string, init: { body: { uri?: string; name?: string }; signal: AbortSignal }) =>
      new Promise((done, drop) => {
        const one = { name: (init.body.uri ?? init.body.name)!, stopped: false, end: () => done({ status: 200, json: async () => ({ ok: true, leaf: "upload-0a1b2c3d4e5f6071.jpg" }) }) };
        init.signal.addEventListener("abort", () => ((one.stopped = true), drop(new Error("aborted"))));
        line.push(one);
      })) as unknown as typeof fetch;
    return { line, port: liveFiles({ url: "https://gateway.test/files/attachment", token: async () => "t", fetchImpl }) };
  }
  const four = ["a", "b", "c", "d"].map((uri) => picture({ uri, name: `${uri}.png` }));
  test("one removed while it waits is never sent", async () => {
    const { line, port } = heldOpen();
    const { files } = takeFiles(four, 0, port);
    await settle();
    files[2]!.release();
    files[3]!.release();
    line[0]!.end();
    line[1]!.end();
    await settle();
    expect(line.map(({ name }) => name)).toEqual(["a", "b"]);
    // And the places are free again.
    takeFiles(four.slice(2), 0, port);
    await settle();
    expect(line.map(({ name }) => name)).toEqual(["a", "b", "c", "d"]);
  });
  test("one removed while it goes up is stopped, and the next takes its place", async () => {
    const { line, port } = heldOpen();
    const { files } = takeFiles(four.slice(0, 2), 0, port);
    await settle();
    files.forEach((each) => each.release());
    const next = takeFiles(four.slice(2, 3), 0, port).files[0]!;
    await settle();
    expect(line.map(({ name, stopped }) => [name, stopped])).toEqual([["a", true], ["b", true], ["c", false]]);
    line[2]!.end();
    await next.settled;
    expect(next.state.is).toBe("stored");
  });
  test("a browser's files all go at once, as they did", async () => {
    const { line, port } = heldOpen();
    ["a.csv", "b.csv", "c.csv"].forEach((name) => void port.store(new File(["x"], name, { type: "text/csv" }), "text/csv"));
    await settle();
    expect(line.map(({ name }) => name)).toEqual(["a.csv", "b.csv", "c.csv"]);
  });
  test("a picture too big to hold is named, and the rest join", () => {
    const taken = takeFiles([picture({ size: 40_000_001 }), picture({ name: "" })], 0, fakeFiles());
    expect(taken.say).toBe("IMG_0042.PNG is over 40 MB.");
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

describe("a photo over what the store takes", () => {
  const big = { ...SHOT, uri: "file:///cache/big.jpg", fileName: "IMG_0048.JPG", mimeType: "image/jpeg", fileSize: 12_000_000 };
  const storing = () => {
    const stored: Held[] = [];
    const files: FilesPort = { store: async (file) => (stored.push(file), { ok: true, leaf: "upload-0a1b2c3d4e5f6071.jpg" }), read: async () => null };
    return { stored, files };
  };
  const answer = (page: (typeof mockPages)[number], data: string) => act(async () => page.props.onMessage!({ nativeEvent: { data } }));
  beforeEach(() => {
    mockPages.length = 0;
    mockWritten.length = 0;
    mockPhotos.mockResolvedValue({ canceled: false, assets: [big] });
  });
  test("a big photo is made smaller, and the smaller one is sent", async () => {
    const { stored, files } = storing();
    await openReply(files);
    await choose("Photos");
    expect(stored).toEqual([]);
    await act(async () => mockPages[0]!.props.onLoadEnd!());
    expect(mockPages[0]!.given).toEqual(['shrink("data:image/jpeg;base64,QklH");true;']);
    await answer(mockPages[0]!, "c21hbGw=");
    await settle();
    expect(stored).toEqual([{ uri: mockWritten[0]!.uri, name: "IMG_0048.JPG", type: "image/jpeg", size: 5 }]);
    expect(new TextDecoder().decode(mockWritten[0]!.bytes)).toBe("small");
  });
  test("one the page can't read says so, and nothing is sent", async () => {
    const { stored, files } = storing();
    await openReply(files);
    await choose("Photos");
    await answer(mockPages[0]!, "");
    await settle();
    expect(find("agent-mail-shelf")!.textContent).toContain("This picture can't be read.");
    expect(stored).toEqual([]);
  });
  test("a box put away hands its picture to the next one", async () => {
    const { stored, files } = storing();
    await openReply(files);
    await choose("Photos");
    await act(async () => root.render(null));
    await openReply(files);
    expect(mockPages.length).toBeGreaterThan(1);
    await answer(mockPages.at(-1)!, "c21hbGw=");
    await settle();
    expect(stored).toHaveLength(1);
  });
});

// An iPhone's keyboard, which no browser has: seen on the simulator, where the press only put the keyboard away.
test("the first press on Try again or Remove counts with the keyboard up", () => {
  const shelf = Shelf({ quotes: [], files: [], onDropQuote: () => {}, onDropFile: () => {}, locked: false });
  const list = (shelf.props as { children: ReactElement<{ keyboardShouldPersistTaps?: string }> }).children;
  expect(list.props.keyboardShouldPersistTaps).toBe("handled");
});
