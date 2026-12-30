import { afterEach, expect, jest, test } from "@jest/globals";
import type { Id } from "@context/convex/_generated/dataModel";
import { setObjectServes } from "../features/console/files/fileBrowser/objectServes";
import { useMoveAndTrash } from "../features/console/files/useMoveAndTrash";

const mockLegacy = jest.fn(async () => "deferred");
jest.mock("react", () => ({ useMemo: (make: () => unknown) => make() }));
jest.mock("convex/react", () => ({ useAction: () => mockLegacy }));
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => ({ accessToken: "grant" }),
}));
jest.mock("../features/console/placeholderData", () => ({ MCP_ENDPOINT: "https://gateway.example/mcp" }));

const workspaceId = "work" as Id<"workspaces">;
const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
  setObjectServes(workspaceId, false);
  mockLegacy.mockClear();
});

test("moves and trash outside a file browser preserve the object receipt and version", async () => {
  setObjectServes(workspaceId, true);
  const moved = { kind: "moved", from: "a.md", to: "b.md", paths: ["a.md"], etag: "v2" };
  const send = jest.fn(async () => ({ ok: true, status: 200, json: async () => moved }));
  globalThis.fetch = send as unknown as typeof fetch;
  const actions = useMoveAndTrash();
  const move = { from: "a.md", to: "b.md", expectedEtag: "v1" };
  const trash = { path: "a.md", expectedEtag: "v1" };
  await expect(actions.moveEntry({ workspaceId, ...move })).resolves.toMatchObject(moved);
  await expect(actions.trashEntry({ workspaceId, ...trash })).resolves.toMatchObject(moved);
  expect(send).toHaveBeenCalledWith("https://gateway.example/files/move", expect.objectContaining({ body: JSON.stringify(move) }));
  expect(send).toHaveBeenCalledWith("https://gateway.example/files/trash", expect.objectContaining({ body: JSON.stringify(trash) }));
  expect(mockLegacy).not.toHaveBeenCalled();
});
