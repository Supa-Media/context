/**
 * The gateway for a test of the console's hooks: `import "./gatewayActions";` above the hook under test.
 *
 * These tests drive the file browser over actions they name (`actions["functions/files:readNote"]`), handed out by their
 * own `convex/react` mock. The app reads, lists, saves, moves, copies and trashes notes through the gateway alone (SUPA-93), so this answers its requests
 * from those same actions, called with `{workspaceId, path}` (a move with `moveEntry`, `trashEntry`, `restoreTrashEntry`
 * and `archiveEntry`, a copy with `copyEntry` and `duplicateEntry`, a save with `writeNote`), and each test stays about the browser and not about a transport. The
 * transport has its own tests: `useReadNote.test.ts`, `gatewayNoteRead.test.ts`, `gatewayNoteWrite.test.ts`,
 * `objectFileOps.test.ts`.
 */
import { jest } from "@jest/globals";

type Action = (args: Record<string, unknown>) => Promise<unknown>;
type Token = (() => Promise<string>) & { workspaceId: string };

/** The test's own action of that name, by its mock of `useAction`, which is no hook there. */
function mockAction(name: string): Action {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { useAction: actionOf } = require("convex/react") as { useAction: (ref: unknown) => Action };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { makeFunctionReference } = require("convex/server") as typeof import("convex/server");
  return actionOf(makeFunctionReference<"action">(name));
}

jest.mock("../features/console/files/pinnedReach", () => ({
  throughReach: async (_deps: unknown, at: { workspaceId: string; slug: string | null }, read: (address: unknown) => Promise<unknown>) =>
    await read({ slug: at.slug, token: Object.assign(async () => "grant", { workspaceId: at.workspaceId }) }),
}));

jest.mock("../features/console/files/gatewayNoteRead", () => ({
  ...(jest.requireActual("../features/console/files/gatewayNoteRead") as object),
  readNoteThroughGateway: async ({ token, path }: { token: Token; path: string }) =>
    await mockAction("functions/files:readNote")({ workspaceId: token.workspaceId, path }),
  readNotesThroughGateway: async ({ token, paths, plain }: { token: Token; paths: string[]; plain?: boolean }) =>
    ((await mockAction("functions/files:readNotes")({ workspaceId: token.workspaceId, paths, ...(plain === true ? { plain } : {}) })) as { results: unknown[] }).results,
}));

jest.mock("../features/console/files/useWriteNote", () => {
  const write = async (args: Record<string, unknown>) => await mockAction("functions/files:writeNote")(args);
  return { ...(jest.requireActual("../features/console/files/useWriteNote") as object), useWriteNote: () => write };
});

jest.mock("../features/console/files/fileBrowser/listFolder", () => ({
  listFolder: async ({ workspaceId, path }: { workspaceId: string; path: string }) => await mockAction("functions/files:listFiles")({ workspaceId, path }),
}));

jest.mock("../features/console/files/fileBrowser/visibleNotePaths", () => ({
  visibleNotePaths: async ({ token, withSheets }: { token: Token; withSheets: boolean }) => {
    const found = (await mockAction("functions/files:notePaths")({ workspaceId: token.workspaceId, ...(withSheets ? { withSheets } : {}) })) as { paths: string[] | null };
    if (found.paths === null) throw new Error("Could not list all files.");
    return found.paths;
  },
}));

jest.mock("../features/console/files/objectFileOps", () => {
  const through = (name: string) => async (target: { workspaceId: string }, body: Record<string, unknown>) =>
    (await mockAction(`functions/files:${name}`)({ workspaceId: target.workspaceId, ...body })) ?? {};
  return {
    ...(jest.requireActual("../features/console/files/objectFileOps") as object),
    objectMove: through("moveEntry"),
    objectTrash: through("trashEntry"),
    objectRestore: through("restoreTrashEntry"),
    objectArchive: through("archiveEntry"),
    objectCopy: through("copyEntry"),
    objectDuplicate: through("duplicateEntry"),
  };
});
