/** What an address the iPhone opens the app with may do. */
import { beforeEach, describe, expect, test } from "@jest/globals";
import { redirectSystemPath } from "../../app/+native-intent";
import { openedWith, shareKeyOf } from "../../features/shareIn/address";
import { onShare, shareArrived, shareTaken, shareWaiting } from "../../features/shareIn/arrived";

const SHARE = "context://dataUrl=contextShareKey#media";
const go = (path: string) => redirectSystemPath({ path, initial: true });

beforeEach(() => { const left = shareWaiting(); if (left !== null) shareTaken(left); });

describe("a web link", () => {
  test("opens the page it names", () => {
    expect(go("https://context.lc/console/ada/projects/boat.md?v=2#plan")).toBe("/console/ada/projects/boat.md?v=2#plan");
    expect(go("https://www.context.lc/meetings/abc123")).toBe("/meetings/abc123");
    expect(go("https://context.lc/alert/abc")).toBe("/alert/abc");
  });

  test.each([
    "https://context.lc/meetings?quickAction=meeting",
    "https://context.lc/meetings?QUICKACTION=meeting",
    "https://context.lc/meetings?quick%41ction=meeting",
    "https://context.lc/meetings?quickAction=x&quickAction=meeting",
    "https://context.lc/meetings?quickAction[]=meeting",
  ])("never records: %s", (link) => {
    expect(new URL(go(link), "https://x.invalid").pathname).toBe("/meetings");
    expect(decodeURIComponent(go(link)).toLowerCase()).not.toContain("quickaction");
  });

  test("never ends a recording, and keeps what else the address says", () => {
    expect(go("https://context.lc/meetings/abc?activityAction=end&controlToken=t&day=today")).toBe("/meetings/abc?day=today");
  });

  test.each([
    "https://context.lc/authorize?client_id=x", "https://context.lc/signin?code=123456", "https://context.lc/connect/google", "https://context.lc/s/abc",
    "https://context.lc/consoles", "https://context.lc.example.com/console/ada", "https://example.com/console/ada", "http://context.lc/console/ada",
    "https://context.lc@example.com/console/ada", "https://context.lc/console/../authorize?client_id=x", "https://",
  ])("opens the front door instead of %s", (link) => {
    expect(go(link)).toBe("/console");
  });
});

describe("the app's own addresses", () => {
  test.each(["context:///meetings?quickAction=meeting", "context:///meetings/abc?activityAction=pause&controlToken=t", "/console/ada/a.md", "context:///console/ada?quickAction=note", ""])("still do what they did: %s", (path) => {
    expect(go(path)).toBe(path);
    expect(shareWaiting()).toBeNull();
  });
});

describe("a share", () => {
  test.each(["media", "file", "weburl", "text"])("of kind %s waits, and the app opens at its front door", (kind) => {
    const url = `context://dataUrl=contextShareKey#${kind}`;
    expect(go(url)).toBe("/console");
    expect(shareWaiting()).toBe(url);
  });

  test("in a shape nobody knows is neither saved nor shown as a missing page", () => {
    for (const odd of ["context://dataUrl=contextShareKey", "context://dataUrl=a/b#media", "context://dataUrl=key#other", "context://dataurl=contextShareKey#media&x=1"]) expect(openedWith(odd)).toEqual({ kind: "page", path: "/console" });
    expect(shareWaiting()).toBeNull();
    expect(go(`https://context.lc/console?next=${encodeURIComponent(SHARE)}`)).toContain("/console?next=");
    expect(shareWaiting()).toBeNull();
  });

  test("the newest waits, and taking up the older one doesn't drop it", () => {
    let told = 0;
    const off = onShare(() => { told += 1; });
    shareArrived("first");
    shareArrived("second");
    shareTaken("first");
    expect([shareWaiting(), told]).toEqual(["second", 2]);
    shareTaken("second");
    off();
    shareArrived("third");
    expect([shareWaiting(), told]).toEqual(["third", 3]);
  });

  test("its key is read only from a share's own address", () => {
    expect(shareKeyOf(SHARE)).toBe("contextShareKey");
    expect(shareKeyOf("context:///meetings")).toBeNull();
  });
});
