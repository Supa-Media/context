import { afterEach, expect, jest, test } from "@jest/globals";
import { readWorkspaceImage } from "../features/console/files/readWorkspaceImage";

const original = globalThis.fetch;
const image = { bytes: new ArrayBuffer(2), contentType: "image/png" };
const legacy = jest.fn(async () => image);
const read = (token = async () => "first", leaf = "photo.png") =>
  readWorkspaceImage("https://example.org/mcp", token, "note.md", leaf, legacy);

afterEach(() => {
  globalThis.fetch = original;
  legacy.mockClear();
});

test.each([401, 403, 404, 500, 200])("a denied or invalid response (%i) never reopens through Convex", async (status) => {
  globalThis.fetch = jest.fn(async () => ({ status, headers: { get: () => "text/html" } })) as unknown as typeof fetch;
  await expect(read()).rejects.toThrow("Image unavailable");
  expect(legacy).not.toHaveBeenCalled();
  expect(globalThis.fetch).toHaveBeenCalledTimes(status === 401 ? 2 : 1);
});

test("a rejected grant refreshes once and reads only the new response", async () => {
  let calls = 0;
  globalThis.fetch = jest.fn(async () => ({
    status: ++calls === 1 ? 401 : 200, headers: { get: () => "IMAGE/PNG; charset=binary" }, arrayBuffer: async () => image.bytes,
  })) as unknown as typeof fetch;
  const mint = jest.fn(async () => "first");
  await expect(read(mint)).resolves.toEqual(image);
  expect(mint.mock.calls).toEqual([[false], [{ rejected: "first" }]]);
  expect(legacy).not.toHaveBeenCalled();
});

test("no initial grant and nonpictures retain the legacy reader", async () => {
  globalThis.fetch = jest.fn() as unknown as typeof fetch;
  await read(async () => "");
  await read(undefined, "clip.mp3");
  expect(globalThis.fetch).not.toHaveBeenCalled();
  expect(legacy).toHaveBeenCalledTimes(2);
});
