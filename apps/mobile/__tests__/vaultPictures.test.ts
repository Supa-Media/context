import { webcrypto } from "node:crypto";
import { beforeAll, describe, expect, test } from "@jest/globals";
import { parseImageLine } from "../features/console/files/imageLine";
import type { PictureEncoder } from "../features/console/files/fileBrowser/compressPastedPicture";
import { planVaultFiles, vaultFingerprint, vaultPlanForStrategy, type PickedVaultFile, type VaultPlan } from "../features/onboarding/vaultImport";
import { planVaultPictures } from "../features/onboarding/vaultPictures";

beforeAll(() => {
  if (globalThis.crypto?.subtle === undefined) Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
});

function picked(path: string, body: string): PickedVaultFile {
  const bytes = new TextEncoder().encode(body);
  return { path: `Export/${path}`, size: bytes.byteLength, type: "", read: async () => bytes.slice().buffer as ArrayBuffer };
}

/** Halves a picture and calls it WebP, as a canvas would. */
const encoder: PictureEncoder = async ({ bytes }) => ({ bytes: bytes.slice(0, bytes.byteLength / 2), contentType: "image/webp" });

const planned = (files: Record<string, string>): Promise<VaultPlan> =>
  planVaultPictures(planVaultFiles(Object.entries(files).map(([path, body]) => picked(path, body))), encoder);
const at = (plan: VaultPlan, path: string) => plan.files.find((file) => file.path === path && file.leaf !== undefined) ?? plan.files.find((file) => file.path === path)!;
const keptAsFile = (plan: VaultPlan, path: string) => plan.files.some((file) => file.path === path && file.leaf === undefined);
const words = async (plan: VaultPlan, path: string) => new TextDecoder().decode(await at(plan, path).read());

describe("the pictures in an imported folder", () => {
  test("a note's picture is stored compressed, and the note is pointed at it", async () => {
    const plan = await planned({
      "notes/Kitchen.md": "# Kitchen\n\n![The plan](../attachments/plan.png)\n",
      "attachments/plan.png": "a picture of the plan",
    });
    const picture = at(plan, "attachments/plan.png");
    expect(picture.leaf).toMatch(/^paste-[0-9a-f]{16}\.webp$/);
    expect(picture.contentType).toBe("image/webp");
    expect((await picture.read()).byteLength).toBe(picture.size);
    const text = await words(plan, "notes/Kitchen.md");
    expect(text).toBe(`# Kitchen\n\n![The plan](${picture.leaf})\n`);
    expect(at(plan, "notes/Kitchen.md").size).toBe(new TextEncoder().encode(text).byteLength);
    expect(plan.totalBytes).toBe(plan.files.reduce((sum, file) => sum + file.size, 0));
    expect(parseImageLine(text.split("\n")[2]!)?.images[0]?.target).toBe(picture.leaf);
  });

  test.each([
    ["brackets and a title", '![a](<../attachments/my plan.png> "Plan (old)")', "![a](LEAF)"],
    ["an encoded name", "![a](../attachments/my%20plan.png)", "![a](LEAF)"],
    ["a path from the top of the folder", "![a](attachments/my%20plan.png)", "![a](LEAF)"],
    ["Obsidian's name alone, with a width", "![[my plan.png|320]]", "![[LEAF|320]]"],
    ["a picture that is itself a link", "[![a](../attachments/my%20plan.png)](https://example.com)", "[![a](LEAF)](https://example.com)"],
    ["a link, which keeps its words", "See [the plan](../attachments/my%20plan.png) first.", "See the plan ![[LEAF]] first."],
    ["a wikilink with its own words", "See [[my plan.png|the plan]].", "See the plan ![[LEAF]]."],
    ["a link to the picture at full size", "[![a](../attachments/my%20plan.png)](../attachments/my%20plan.png)", "![a](LEAF)"],
    ["raw spaces", "![a](../attachments/my plan.png)", "![a](LEAF)"],
    ["a size after the target", "![a](../attachments/my%20plan.png =300x200)", "![a](LEAF)"],
    ["the end of a path", "![[attachments/my plan.png]]", "![[LEAF]]"],
    ["a table's escaped pipe", "| ![[my plan.png\\|100]] |", "| ![[LEAF\\|100]] |"],
    ["a wikilink whose words hold a pipe", "[[my plan.png|Front | back]]", "Front | back ![[LEAF]]"],
    ["another embed on the same line", "![x](gone) ![a](../attachments/my%20plan.png)", "![x](gone) ![a](LEAF)"],
    ["two on a line", "![[my plan.png]] ![b](../attachments/my%20plan.png)", "![[LEAF]] ![b](LEAF)"],
  ])("%s", async (_name, written, wanted) => {
    const plan = await planned({ "notes/a.md": written, "attachments/my plan.png": "a picture" });
    expect(await words(plan, "notes/a.md")).toBe(wanted.replaceAll("LEAF", at(plan, "attachments/my plan.png").leaf!));
  });

  test.each([
    ["![a](a.png#center) middle words ![b](b.png)", "![a](A) middle words ![b](B)"],
    ["- [a](a.png#x), see [notes](n.md) and [b](b.png)", "- a ![[A]], see [notes](n.md) and b ![[B]]"],
    ["[a](a.png#x) and (see b.png)", "a ![[A]] and (see b.png)"],
    ["[d](n.md) keep me ![b](./x/../b.png)", "[d](n.md) keep me ![b](B)"],
    ["[d](n.md) keep me (x/../b.png)", "[d](n.md) keep me (x/../b.png)"],
    ['![x](a.png "one" two) kept words ("three")', '![x](a.png "one" two) kept words ("three")'],
    ["x | [b](b.png)", "x | [b](b.png)"],
  ])("words between links are never swallowed: %s", async (written, wanted) => {
    const plan = await planned({ "n.md": written, "all.md": "![[a.png]]![[b.png]]", "a.png": "first picture", "b.png": "second picture" });
    const want = wanted.replaceAll(/\bA\b/g, at(plan, "a.png").leaf!).replaceAll(/\bB\b/g, at(plan, "b.png").leaf!);
    expect(await words(plan, "n.md")).toBe(want);
  });

  test("a note that can no longer be read stops the import, and is never sent empty", async () => {
    const note = picked("n.md", "precious words ![x](a.png)");
    let gone = false;
    const plan = await planVaultPictures(planVaultFiles([{ ...note, read: async () => {
      if (gone) throw new Error("NotReadableError");
      return await note.read();
    } }, picked("a.png", "a picture")]), encoder);
    gone = true;
    await expect(at(plan, "n.md").read()).rejects.toThrow("NotReadableError");
  });

  test("a file name as the picture's own words does not keep a second copy", async () => {
    const plan = await planned({ "n.md": "![a.png](a.png)", "a.png": "a picture" });
    expect(keptAsFile(plan, "a.png")).toBe(false);
  });

  test("many pictures with one name, and long lines, do not freeze the page", async () => {
    const files: Record<string, string> = { "brackets.md": `${"[".repeat(100_000)}\n${"[[a.png|".repeat(10_000)}` };
    for (let index = 0; index < 1_000; index += 1) files[`p${index}/image.png`] = `picture ${index}`;
    for (let index = 0; index < 50; index += 1) files[`n${index}.md`] = "![x](image.png)\n".repeat(200);
    const started = Date.now();
    await planned(files);
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  test("a file name with parentheses", async () => {
    const plan = await planned({ "a.md": "![a](image%20(1).png) and ![[image (1).png]]", "image (1).png": "a picture" });
    const { leaf } = at(plan, "image (1).png");
    expect(await words(plan, "a.md")).toBe(`![a](${leaf}) and ![[${leaf}]]`);
    expect(keptAsFile(plan, "image (1).png")).toBe(false);
  });

  test.each([
    ["front matter", { "n.md": '---\ncover: "[[a.png]]"\n---\n![[a.png]]' }, '---\ncover: "[[a.png]]"\n---\n![[LEAF]]'],
    ["a property line", { "n.md": "cover:: [[a.png]]\n![[a.png]]" }, "cover:: [[a.png]]\n![[LEAF]]"],
    ["HTML, encoded", { "n.md": '<img src="x/a%2Epng"> <img src="x/a.png"> ![[a.png]]' }, '<img src="x/a%2Epng"> <img src="x/a.png"> ![[LEAF]]'],
    ["HTML, encoded with parentheses", { "n.md": '<img src="x/a%20(1).png"> ![[a (1).png]]' }, '<img src="x/a%20(1).png"> ![[LEAF]]', "x/a (1).png"],
    ["a drawing's file map", { "n.md": "![[a.png]]", "d.excalidraw.md": "9f8e7d: [[a.png]]" }, "![[LEAF]]"],
    ["an Obsidian canvas", { "n.md": "![[a.png]]", "b.canvas": '{"file":"x/a.png"}' }, "![[LEAF]]"],
  ])("%s keeps what it named: the picture is a file as well", async (_name, files, wanted, path = "x/a.png") => {
    const plan = await planned({ ...(files as Record<string, string>), [path]: "a picture" });
    expect(await words(plan, "n.md")).toBe(wanted.replaceAll("LEAF", at(plan, path).leaf!));
    expect(keptAsFile(plan, path)).toBe(true);
    if ("d.excalidraw.md" in files) expect(await words(plan, "d.excalidraw.md")).toBe("9f8e7d: [[a.png]]");
  });

  test("a note that is not UTF-8 uploads byte for byte", async () => {
    const bytes = new Uint8Array([0x63, 0x61, 0x66, 0xe9, ...new TextEncoder().encode(" ![x](a.png)")]);
    const note: PickedVaultFile = { path: "Export/n.md", size: bytes.byteLength, type: "", read: async () => bytes.slice().buffer };
    const plan = await planVaultPictures(planVaultFiles([note, picked("a.png", "a picture"), picked("m.md", "![x](a.png)")]), encoder);
    expect(new Uint8Array(await at(plan, "n.md").read())).toEqual(bytes);
    expect(keptAsFile(plan, "a.png")).toBe(true);
  });

  test("pictures upload before the notes that name them, exactly as they were named", async () => {
    let calls = 0;
    const once: PictureEncoder = async (picture, options) => {
      calls += 1;
      if (calls > 1) throw new Error("no second pass");
      return await encoder(picture, options);
    };
    const plan = vaultPlanForStrategy(await planVaultPictures(planVaultFiles([picked("A/n.md", "![[z.png]]"), picked("z/z.png", "a picture")]), once), "folder");
    expect(plan.files.map((file) => file.path)).toEqual(["Imports/Export/z/z.png", "Imports/Export/A/n.md"]);
    const sent = Buffer.from(await crypto.subtle.digest("SHA-256", await plan.files[0]!.read())).toString("hex");
    expect(plan.files[0]!.leaf).toBe(`paste-${sent.slice(0, 16)}.webp`);
  });

  test("a name a Mac split into two characters is still found", async () => {
    const plan = await planned({ "notes/a.md": "![a](../attachments/caf\u00e9.png)", "attachments/cafe\u0301.png": "a picture" });
    expect(await words(plan, "notes/a.md")).toContain("(paste-");
  });

  test("code, web pictures, other files and a name two pictures share stay as written", async () => {
    const text = "`![[a.png]]`\n![b](https://example.com/a.png)\n[c](../attachments/c.pdf)\n![[two.png]]\n![gone](../attachments/gone.png)\n";
    const plan = await planned({
      "notes/n.md": text,
      "attachments/a.png": "one",
      "attachments/c.pdf": "pdf",
      "x/two.png": "1",
      "y/two.png": "2",
    });
    expect(await words(plan, "notes/n.md")).toBe(text);
    expect(plan.files.some((file) => file.leaf !== undefined)).toBe(false);
  });

  test("a picture no note names stays a file, and nothing is dropped", async () => {
    const plan = await planned({ "n.md": "![[a.png]]", "a.png": "first picture", "b.png": "second picture" });
    expect(plan.files).toHaveLength(3);
    expect(at(plan, "b.png").leaf).toBeUndefined();
  });

  test("a browser that compresses differently does not resume the other's import", async () => {
    const source = planVaultFiles([picked("n.md", "![[a.png]]"), picked("a.png", "a picture")]);
    const flipped: PictureEncoder = async ({ bytes }) => ({ bytes: new Uint8Array(bytes).reverse().slice(0, bytes.byteLength / 2).buffer as ArrayBuffer, contentType: "image/webp" });
    const [one, again, other] = [await planVaultPictures(source, encoder), await planVaultPictures(source, encoder), await planVaultPictures(source, flipped)];
    expect(vaultFingerprint(one, "merge")).toBe(vaultFingerprint(again, "merge"));
    expect(vaultFingerprint(one, "merge")).not.toBe(vaultFingerprint(other, "merge"));
  });
});
