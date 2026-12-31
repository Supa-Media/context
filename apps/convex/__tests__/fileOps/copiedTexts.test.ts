/**
 * A folder's copy hands its notes to the apps in batches (`lib/fileOps/copiedTexts.ts`): each text lands at its own
 * path, no batch is larger than an app takes, and a folder that fails part way leaves only whole copies.
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { type FileStore, copyPath } from "../../functions/lib/fileOps";
import { COPY_BATCH, type CopiedTexts } from "../../functions/lib/fileOps/copiedTexts";
import { clearanceOf } from "../../functions/lib/clearance";
import { keyedBucket } from "./keyedFixture.fileops1.helpers";
import { attachCopiedTexts } from "../../functions/lib/filesFns/attachCopiedTexts";

afterEach(() => {
  vi.unstubAllEnvs();
});

const OWNER = clearanceOf("private");
const name = (at: number) => `note-${String(at).padStart(3, "0")}.md`;

async function folder(count: number, copiedTexts: CopiedTexts) {
  const f = await keyedBucket(Object.fromEntries(Array.from({ length: count }, (_, at) => [`1-projects/big/${name(at)}`, `text ${at}\n`])));
  const store = Object.create(f.store, { copiedTexts: { value: copiedTexts } }) as FileStore;
  const text = async (path: string) => (await f.store.get(path))?.text() ?? null;
  return { store, text };
}

describe("a folder's copy asks the apps in batches", { timeout: 60_000 }, () => {
  test("a folder past one batch: each text at its own path, and no ask larger than a batch", async () => {
    const asked: number[] = [];
    const count = COPY_BATCH.notes + 3;
    const { store, text } = await folder(count, async (notes) => {
      asked.push(notes.length);
      return notes.map(({ path, content }) => `${path} was ${content}`);
    });
    await copyPath(store, { from: "1-projects/big", to: "1-projects/again", clearance: OWNER });
    expect(asked).toEqual([COPY_BATCH.notes, 3]);
    for (let at = 0; at < count; at += 1) {
      expect(await text(`1-projects/again/${name(at)}`)).toBe(`1-projects/again/${name(at)} was text ${at}\n`);
      expect(await text(`1-projects/big/${name(at)}`)).toBe(`text ${at}\n`);
    }
  });
});

test("only a copy in a workspace whose notes live in its object asks the apps", () => {
  const attached = (kind: string, inObject: boolean) => {
    const store = {} as FileStore;
    vi.stubEnv("STORAGE_MOVER_ORIGIN", "https://gateway.example.invalid");
    vi.stubEnv("GATEWAY_SECRET", "fake-gateway-secret-for-tests-only");
    attachCopiedTexts({} as never, { workspaceId: "w" as never, scope: "private", operation: { kind, workspaceSlug: "supa" } }, store, inObject);
    return "copiedTexts" in store;
  };
  expect([attached("copy", true), attached("duplicate", true), attached("copy", false), attached("move", true)]).toEqual([true, true, false, false]);
});
