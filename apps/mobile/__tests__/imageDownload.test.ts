import { expect, test } from "@jest/globals";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectNotes } from "../features/console/files/download";
import { withNoteImages } from "../features/console/files/imageDownload";
import { buildZip } from "../features/console/files/zip";

const bytes = (text: string) => new TextEncoder().encode(text);
const picture = new Blob([new Uint8Array([137, 80, 78, 71, 0, 255])], { type: "image/png" });

test("the extracted ZIP opens both styles of links, with one copy of the image and no private files", async () => {
  const seen: string[] = [];
  const publicText = '![photo](paste.png "at noon") and ![[paste.png|320]]';
  const notes = await collectNotes(["café/day.md", "private.md"], async () => [
    { path: "café/day.md", outcome: "read", note: { text: publicText } },
    { path: "private.md", outcome: "error", code: "FILE_NOT_FOUND", message: "Unavailable" },
  ]);
  const result = await withNoteImages(notes.entries, async (path, leaf) => {
    seen.push(path + " " + leaf);
    return picture;
  });
  expect(seen).toEqual(["café/day.md paste.png"]);
  expect(result.missed).toBe(0);
  expect(new TextDecoder().decode(notes.entries[0].bytes)).toBe(publicText);
  const dir = mkdtempSync(join(tmpdir(), "images-"));
  try {
    const zip = join(dir, "test.zip");
    writeFileSync(zip, buildZip(result.entries));
    execFileSync("unzip", ["-q", zip, "-d", dir]);
    expect(readFileSync(join(dir, "café/day.md"), "utf8")).toBe('![photo](../Images/paste.png "at noon") and ![[Images/paste.png|320]]');
    expect(readFileSync(join(dir, "Images/paste.png"))).toEqual(Buffer.from(await picture.arrayBuffer()));
    expect(execFileSync("unzip", ["-Z1", zip], { encoding: "utf8" }).trim().split("\n")).toEqual(["café/day.md", "Images/paste.png"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("skip web and unsafe paths, code, other attachments and sheets, and preserve missing references", async () => {
  const body = "![x](https://example.test/a.jpg) ![[../x.png]] ![[sound.mp3]] `![[example.png]]` ![[gone.png]]";
  const entries = [{ path: "day.md", bytes: bytes(body) }, { path: "table.csv", bytes: bytes("![[cell.png]]") }];
  const seen: string[] = [];
  const result = await withNoteImages(entries, async (_, leaf) => {
    seen.push(leaf);
    throw new Error("Permission changed");
  });
  expect(seen).toEqual(["gone.png"]);
  expect(result.missed).toBe(1);
  expect(result.entries).toEqual(entries);
});

test("a second readable note can still supply an image, and an existing folder is left alone", async () => {
  const entries = ["images/already.md", "b.md"].map(path => ({ path, bytes: bytes("![[photo.png]]") }));
  const result = await withNoteImages(entries, async path => path === "b.md" ? picture : null);
  expect(result.missed).toBe(0);
  expect(result.entries.map(entry => entry.path)).toEqual(["images/already.md", "b.md", "Images-2/photo.png"]);
  for (const entry of result.entries.slice(0, 2)) expect(new TextDecoder().decode(entry.bytes)).toBe("![[Images-2/photo.png]]");
});

test("long storage names and names reserved on Windows extract under safe local names", async () => {
  const leaf = "p".repeat(300) + ".png";
  const entries = [{ path: "a.md", bytes: bytes("![a](" + leaf + ") ![[CON.png]]") }];
  const result = await withNoteImages(entries, async () => picture);
  expect(result.entries.map(entry => entry.path)).toEqual(["a.md", "Images/image-1.png", "Images/image-2.png"]);
  expect(new TextDecoder().decode(result.entries[0].bytes)).toBe("![a](Images/image-1.png) ![[Images/image-2.png]]");
});

test("cover images and tab icons in front matter are included, without touching prose", async () => {
  const body = '---\r\nimage: "cover.jpg"\r\nFavicon: icon.png\r\n---\r\nPhoto of an image: ignore.png';
  const result = await withNoteImages([{ path: "pages/day.md", bytes: bytes(body) }], async () => picture);
  expect(result.entries.map(entry => entry.path)).toEqual(["pages/day.md", "Images/cover.jpg", "Images/icon.png"]);
  expect(new TextDecoder().decode(result.entries[0].bytes)).toBe(
    '---\r\nimage: "../Images/cover.jpg"\r\nFavicon: ../Images/icon.png\r\n---\r\nPhoto of an image: ignore.png',
  );
});

test("page and website pictures travel too, without changing source code", async () => {
  const body = 'photos: a.png, b.jpg\navatar-dark: logo.png\n<img src="./pic.gif">\nbackground: url("bg.webp")';
  const entries = [{ path: "site.page.md", bytes: bytes(body) }];
  const result = await withNoteImages(entries, async () => picture);
  expect(result.entries[0]).toEqual(entries[0]);
  expect(result.entries.slice(1).map(entry => entry.path)).toEqual([
    "Images/a.png", "Images/b.jpg", "Images/logo.png", "Images/pic.gif", "Images/bg.webp",
  ]);
});

test("a stalled body times out while other images finish, once per unique image", async () => {
  const notes = [{ path: "a.md", bytes: bytes("![[a.png]] ![[b.png]] ![[a.png]]") }];
  const progress: string[] = [];
  const stuck = new Blob(["x"], { type: "image/png" });
  stuck.arrayBuffer = () => new Promise(() => {});
  const result = await withNoteImages(notes, async (_, leaf) => leaf === "a.png" ? stuck : picture,
    undefined, words => progress.push(words), 30);
  expect(result.missed).toBe(1);
  expect(progress).toContain("Collecting 1 of 2 images");
  expect(progress.at(-1)).toBe("Collecting 2 of 2 images");
  expect(new TextDecoder().decode(result.entries[0].bytes)).toBe("![[a.png]] ![[Images/b.png]] ![[a.png]]");
});

test("abort releases pending reads even when a reader ignores the signal, with bounded concurrency", async () => {
  const notes = [{ path: "a.md", bytes: bytes(Array.from({ length: 50 }, (_, i) => "![[a" + i + ".png]]").join(" ")) }];
  const controller = new AbortController();
  const requests: AbortSignal[] = [];
  const work = withNoteImages(notes, async (_, __, signal) => {
    requests.push(signal);
    return new Promise(() => {});
  }, controller.signal);
  await new Promise(resolve => setTimeout(resolve, 20));
  controller.abort();
  await expect(work).rejects.toThrow();
  expect(requests.length).toBe(4);
  expect(requests.every(s => s.aborted)).toBe(true);
});

test("one missing logo referenced by every note has bounded fallback reads", async () => {
  const notes = Array.from({ length: 300 }, (_, i) => ({ path: i + ".md", bytes: bytes("![[logo.png]]") }));
  let attempts = 0;
  const result = await withNoteImages(notes, async () => { attempts++; return null; });
  expect(result.missed).toBe(1);
  expect(attempts).toBe(4);
});

test("a PDF a note links leaves with it, and only as a PDF", async () => {
  const pdf = `file-${"a".repeat(32)}.pdf`;
  const fake = `file-${"b".repeat(32)}.pdf`;
  const entries = [{ path: "site/brief.md", bytes: bytes(`[list](${pdf}#page=2) [other](${fake})`) }];
  const result = await withNoteImages(entries, async (_, leaf) => new Blob([bytes(leaf === pdf ? "%PDF-1.7 whole" : "<html>")], { type: "application/octet-stream" }));
  expect(result.missed).toBe(1);
  expect(result.entries.map((entry) => entry.path)).toEqual(["site/brief.md", `Images/${pdf}`]);
  expect(new TextDecoder().decode(result.entries[0].bytes)).toBe(`[list](../Images/${pdf}) [other](${fake})`);
});
