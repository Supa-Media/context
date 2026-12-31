import { expect, test } from "@jest/globals";
import { visibleNotePaths } from "../features/console/files/fileBrowser/visibleNotePaths";

const first = { status: 200, body: { kind: "notePaths", paths: ["a.md"], cursor: "a.md" } };
function client(...pages: { status: number; body: unknown }[]) {
  const requests: unknown[] = [];
  const options = {
    url: "https://test.invalid/files/tree", withSheets: false, token: async () => "grant",
    fetchImpl: (async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      const page = pages.shift()!;
      return { status: page.status, json: async () => page.body } as Response;
    }) as typeof fetch,
  };
  return { requests, options };
}

test("export keeps asking for sheets through the last page", async () => {
  const { requests, options } = client(first, { status: 200, body: { kind: "notePaths", paths: ["b.csv"], cursor: null } });
  expect(await visibleNotePaths({ ...options, withSheets: true })).toEqual(["a.md", "b.csv"]);
  expect(requests).toEqual([{ paths: "notesAndSheets" }, { paths: "notesAndSheets", cursor: "a.md" }]);
});

test("an answer that is not the whole list is a refusal, on the first page or a later one", async () => {
  for (const failed of [{ status: 409, body: { error: "legacy_tree" } }, { status: 400, body: { error: "invalid_request" } }, { status: 503, body: {} }, { status: 200, body: { ...first.body, paths: [42] } }]) {
    await expect(visibleNotePaths(client(failed).options)).rejects.toMatchObject({ data: { code: "STORAGE_FAILED" } });
    await expect(visibleNotePaths(client(first, failed).options)).rejects.toMatchObject({ data: { code: "STORAGE_FAILED" } });
  }
  await expect(visibleNotePaths(client(first, first).options)).rejects.toMatchObject({ data: { code: "STORAGE_FAILED" } });
  await expect(visibleNotePaths(client({ status: 403, body: {} }).options)).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
});
