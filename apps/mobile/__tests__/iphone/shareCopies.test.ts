/** The share extension's own copy of a file goes once it was read, and nothing else can be deleted. */
import { beforeEach, describe, expect, jest, test } from "@jest/globals";

const mockGone: string[] = [];
jest.mock("expo-file-system", () => ({
  File: function (uri: string) {
    return { size: 4, arrayBuffer: async () => new ArrayBuffer(4), delete: () => { mockGone.push(uri); } };
  },
}));

import { dropCopy, fileBytes } from "../../features/shareIn/fileBytes";
import { saveShare } from "../../features/shareIn/save";
import type { SharedFile } from "../../features/shareIn/shared";

const HOME = "/private/var/mobile/Containers/Shared/AppGroup/11111111-AAAA";
const at = (path: string, type = "image/jpeg"): SharedFile => ({ path, name: "a.jpg", type, size: 4 });
beforeEach(() => { mockGone.length = 0; });

describe("the share extension's copies", () => {
  test("go whether the file was kept, refused, or failed to upload", async () => {
    const files = [at(`${HOME}/kept.jpg`), at(`${HOME}/film.mov`, "video/quicktime"), at(`${HOME}/failed.jpg`)];
    let asked = 0;
    await saveShare({ text: null, link: null, files }, {
      bytes: fileBytes,
      drop: dropCopy,
      store: async () => { if (++asked === 2) throw new Error("offline"); return { target: "a.webp" }; },
      make: async () => true,
      say: () => {},
    });
    expect(mockGone).toEqual(files.map(({ path }) => `file://${path}`));
  });

  test("are the only thing that can go", () => {
    for (const path of ["/private/var/mobile/Media/DCIM/a.jpg", `${HOME}/../x/a.jpg`, `${HOME}/..`, `${HOME}/%2e%2e/a.jpg`, `${HOME}/Library/a.db`, "https://example.com/Containers/Shared/AppGroup/a/b", ""]) dropCopy(at(path));
    expect(mockGone).toEqual([]);
    dropCopy(at(`file://${HOME}/a%20b.jpg`));
    expect(mockGone).toEqual([`file://${HOME}/a%20b.jpg`]);
  });
});
