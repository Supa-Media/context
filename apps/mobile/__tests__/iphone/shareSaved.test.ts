/** What another app shared, as a note. */
import { beforeEach, describe, expect, jest, test } from "@jest/globals";

let mockNative: unknown = null;
jest.mock("expo-modules-core", () => ({ requireOptionalNativeModule: (name: string) => (name === "ExpoShareIntentModule" ? mockNative : null) }));

import { saveShare, type ShareDoor } from "../../features/shareIn/save";
import { sharedFrom, sharedNote, type Shared } from "../../features/shareIn/shared";
import { takeShared } from "../../features/shareIn/take";

const PAGE = { weburls: [{ url: "https://example.com/boats?a=1", meta: JSON.stringify({ title: "Boats *for* [sale](javascript:x)" }) }], text: "https://example.com/boats?a=1" };
const picture = (name: string, mimeType = "image/jpeg") => ({ path: `/private/group/${name}`, fileName: name, mimeType, fileSize: 1000 });

describe("what the iPhone handed over", () => {
  test("a page, words, or files, as text or as an object", () => {
    expect(sharedFrom(JSON.stringify(PAGE))).toEqual({ text: null, link: { url: "https://example.com/boats?a=1", title: "Boats *for* [sale](javascript:x)" }, files: [] });
    expect(sharedFrom({ text: "  Buy rope.  " })).toEqual({ text: "Buy rope.", link: null, files: [] });
    expect(sharedFrom({ text: "https://example.com/a" })?.link).toEqual({ url: "https://example.com/a", title: "" });
    expect(sharedFrom({ text: "Look https://example.com/a" })).toEqual({ text: "Look https://example.com/a", link: null, files: [] });
    expect(sharedFrom({ files: [picture("a.jpg"), { path: "" }, null] })?.files).toEqual([{ path: "/private/group/a.jpg", name: "a.jpg", type: "image/jpeg", size: 1000 }]);
  });

  test("words typed beside a page are kept with it", () => {
    expect(sharedFrom({ ...PAGE, text: "For the summer" })).toMatchObject({ text: "For the summer", link: { url: "https://example.com/boats?a=1" } });
  });

  test("nothing in it, or nothing safe, is nothing", () => {
    for (const none of [null, undefined, "", "{", "[]", "null", {}, { text: " " }, { files: [] }, { weburls: [{ url: "javascript:alert(1)" }] }, { weburls: [{ url: "file:///etc/passwd" }] }, 7]) expect([none, sharedFrom(none)]).toEqual([none, null]);
  });
});

describe("the note", () => {
  test("a page's title is plain words, so it can't draw a link or a heading of its own", () => {
    const text = sharedNote(sharedFrom(PAGE) as Shared, []);
    expect(text.split("\n")[0]).toMatch(/^# Boats/);
    expect(text).not.toMatch(/[^\\]\]\(/);
    expect(text).toContain("\n\nhttps://example.com/boats?a=1\n");
    expect(sharedNote({ text: null, link: { url: "https://example.com/", title: "One\n# Two" }, files: [] }, []).match(/^# /gm)).toHaveLength(1);
  });

  test("words and pictures go under an empty title, in the order they came", () => {
    expect(sharedNote({ text: "Rope", link: null, files: [] }, ["a.webp", "b.webp"])).toBe("# \n\nRope\n\n![[a.webp]]\n\n![[b.webp]]\n");
  });
});

describe("saving", () => {
  const made: string[] = [];
  const said: string[] = [];
  const stored: string[] = [];
  const door = (over: Partial<ShareDoor> = {}): ShareDoor => ({
    bytes: async (file) => new TextEncoder().encode(`bytes of ${file.name}`).buffer as ArrayBuffer,
    store: async ({ contentType }) => { stored.push(contentType); return { target: `p${stored.length}.webp` }; },
    make: async (text) => { made.push(text); return true; },
    say: (words) => { said.push(words); },
    ...over,
  });
  const files = (...list: ReturnType<typeof picture>[]) => sharedFrom({ files: list }) as Shared;
  beforeEach(() => { made.length = 0; said.length = 0; stored.length = 0; });

  test("several pictures become one note", async () => {
    await saveShare(files(picture("a.jpg"), picture("b.heic", "image/heic")), door());
    expect(stored).toEqual(["image/jpeg", "image/heic"]);
    expect(made).toEqual(["# \n\n![[p1.webp]]\n\n![[p2.webp]]\n"]);
  });

  test("a text file's words are the note's words", async () => {
    await saveShare(files(picture("list.md", "text/markdown")), door());
    expect(made).toEqual(["# \n\nbytes of list.md\n"]);
  });

  test("what can't be kept is said, and the rest is kept", async () => {
    await saveShare(files(picture("a.jpg"), picture("talk.mp4", "video/mp4"), picture("draw.svg", "image/svg+xml")), door());
    expect(made).toEqual(["# \n\n![[p1.webp]]\n"]);
    expect(said.at(-1)).toBe("2 files weren't saved.");
  });

  test("with nothing to keep there is no empty note", async () => {
    await saveShare(files(picture("talk.mp4", "video/mp4")), door());
    expect(made).toEqual([]);
    expect(said.at(-1)).toMatch(/wasn't saved/);
    await saveShare(files(picture("a.jpg")), door({ store: async () => ({ error: "There's no room left." }) }));
    expect([made, said.at(-1)]).toEqual([[], "There's no room left."]);
    await saveShare(files(picture("a.jpg")), door({ bytes: async () => { throw new Error("gone"); } }));
    expect(made).toEqual([]);
  });

  test("a huge file is never read into memory", async () => {
    const read = jest.fn(async () => new ArrayBuffer(1));
    await saveShare(files({ ...picture("a.jpg"), fileSize: 90 * 1024 * 1024 }, { ...picture("b.txt", "text/plain"), fileSize: 5_000_000 }), door({ bytes: read }));
    expect(read).not.toHaveBeenCalled();
  });

  test("a note that never opened is said", async () => {
    await saveShare(sharedFrom({ text: "Rope" }) as Shared, door({ make: async () => false }));
    expect(said).toEqual(["What you shared wasn't saved. Share it again."]);
  });
});

describe("taking it from the iPhone", () => {
  const phone = (answer: (tell: (event: "onChange" | "onError", value?: unknown) => void) => void) => {
    const heard = new Map<string, (event: { value?: unknown }) => void>();
    const removed: string[] = [];
    const cleared: string[] = [];
    mockNative = {
      addListener: (event: string, listener: (event: { value?: unknown }) => void) => { heard.set(event, listener); return { remove: () => { removed.push(event); } }; },
      getShareIntent: async () => answer((event, value) => heard.get(event)?.({ value })),
      clearShareIntent: (key: string) => { cleared.push(key); },
    };
    return { removed, cleared };
  };
  const SHARE = "context://dataUrl=contextShareKey#text";

  test("once, and the phone's copy is cleared", async () => {
    const seen = phone((tell) => tell("onChange", JSON.stringify({ text: "Rope" })));
    expect(await takeShared(SHARE)).toEqual({ text: "Rope", link: null, files: [] });
    expect(seen).toEqual({ removed: ["onChange", "onError"], cleared: ["contextShareKey"] });
  });

  test("an error, or a phone that never answers, is nothing, and nothing keeps listening", async () => {
    let seen = phone((tell) => tell("onError", "no"));
    expect(await takeShared(SHARE)).toBeNull();
    expect(seen.cleared).toEqual(["contextShareKey"]);
    jest.useFakeTimers();
    seen = phone(() => {});
    const waits = takeShared(SHARE);
    await jest.advanceTimersByTimeAsync(20_000);
    expect(await waits).toBeNull();
    expect(seen.removed).toHaveLength(2);
    jest.useRealTimers();
  });

  test("the App Store app, which has no share sheet, and any other address do nothing", async () => {
    mockNative = null;
    expect(await takeShared(SHARE)).toBeNull();
    const seen = phone((tell) => tell("onChange", { text: "x" }));
    expect(await takeShared("context:///meetings")).toBeNull();
    expect(seen.cleared).toEqual([]);
  });
});
