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

test("only a first-page handoff goes to the previous reader", async () => {
  const legacy = { status: 409, body: { error: "legacy_tree" } };
  const { requests, options } = client(legacy);
  expect(await visibleNotePaths(options)).toBeNull();
  expect(requests).toEqual([{ paths: "notes" }]);
  for (const failed of [{ status: 409, body: { error: "not_object" } }, { status: 400, body: { error: "invalid_request" } }]) {
    await expect(visibleNotePaths(client(failed).options)).rejects.toMatchObject({ data: { code: "STORAGE_FAILED" } });
  }
  for (const failed of [legacy, first, { status: 503, body: {} }, { status: 200, body: { ...first.body, paths: [42] } }]) {
    await expect(visibleNotePaths(client(first, failed).options)).rejects.toMatchObject({ data: { code: "STORAGE_FAILED" } });
  }
  await expect(visibleNotePaths(client({ status: 403, body: {} }).options)).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
});
