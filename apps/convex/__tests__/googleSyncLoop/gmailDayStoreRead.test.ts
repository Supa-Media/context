import { describe, expect, test } from "vitest";
import { gmailDayStore } from "../../functions/lib/filesFns/gmailDayStore";
import type { FileStore } from "../../functions/lib/fileOps";
// The R2-shaped object a workspace object's bucket client hands back (`texBucket` in the shared Tex store wire).
// Its `body` and `bodyUsed` are enumerable getters, and reading the body twice throws.
import { r2Shaped } from "../../../../packages/shared/src/texContract/texStoreWire.cjs";

const DAY = "inbox/email/person-at-example-invalid/2026/09/2026-09-08.md";
const MARKDOWN = "---\nrole: day\n---\n\n# 2026-09-08\n\n- Quarterly numbers\n";

/**
 * A store whose reads answer like an object-home workspace's bucket client:
 * a day note is its Markdown, and nothing has started a collaboration document
 * for it, so `gmailDayStore` must answer with the plain text.
 *
 * SABOTAGE RECORD
 *   `{ ...raw, text, arrayBuffer }` in gmailDayStore.get (the pre-fix code)
 *   -> failed: "TypeError: body already read" on the day read, because object
 *   spread invokes the enumerable `body` getter after `text()` spent the body.
 */
function objectHomeStore(): FileStore {
  const bytes = new TextEncoder().encode(MARKDOWN);
  const meta = { key: DAY, etag: "etag-day-1", size: bytes.byteLength, uploaded: new Date(0).toISOString() };
  const store = {
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    async get(key: string) {
      if (key === DAY) return r2Shaped(meta, bytes);
      return null;
    },
    async put() {
      throw new Error("not expected in a read");
    },
    async list() {
      return { objects: [], truncated: false };
    },
    async delete() {},
  };
  return store as unknown as FileStore;
}

describe("gmailDayStore reads a day held in an object-home workspace", () => {
  test("a day with no collaboration document returns its text and etag without throwing", async () => {
    const days = gmailDayStore(objectHomeStore(), undefined);
    const got = await days.get(DAY);
    expect(got).not.toBeNull();
    expect(await got!.text()).toBe(MARKDOWN);
    expect(got!.etag).toBe("etag-day-1");
  });

  test("the returned object keeps its metadata and its text stays readable", async () => {
    const days = gmailDayStore(objectHomeStore(), undefined);
    const got = (await days.get(DAY))!;
    expect(got.etag).toBe("etag-day-1");
    expect(await got.text()).toBe(MARKDOWN);
    expect(await got.text()).toBe(MARKDOWN);
  });

  test("the wrapped store keeps its capabilities field (SUPA-484)", () => {
    const base = objectHomeStore();
    const days = gmailDayStore(base, undefined);
    expect(days.capabilities).toEqual(base.capabilities);
    expect(days.capabilities?.conditionalCreate).toBe(true);
    const withoutCreate = { ...objectHomeStore(), capabilities: { conditionalWrite: true, conditionalCreate: false } } as unknown as FileStore;
    expect(gmailDayStore(withoutCreate, undefined).capabilities?.conditionalCreate).toBe(false);
  });
});
