/**
 * @jest-environment jsdom
 */
import { afterEach, expect, jest, test } from "@jest/globals";
import { act } from "react";
import { useAreasAppSlot } from "../../../../features/console/files/folderPage/AreasPage";
import { rebuiltAreas } from "../../../../features/console/files/folderPage/areas/rebuiltAreas";
import { forgetPageCache } from "../../../../features/console/files/folderPage/pageCache";
import type { FolderPageHost } from "../../../../features/console/files/folderPage/useFolderPage";
import { setJobFoldersNow } from "../../../../features/console/files/jobIcons/jobFoldersNow";
import { close, one, press, show, type, words } from "./given";

jest.mock("../../../../features/console/ConsoleDataContext", () => ({
  ...(jest.requireActual("../../../../features/console/ConsoleDataContext") as object),
  useOptionalConsoleData: () => ({
    demo: true, contexts: [], selectedContextId: null,
    contextPlugins: { state: "ready", settingsError: null, plugins: [{ id: "context-app-areas", enabled: true }] },
  }),
}));
jest.mock("convex/react", () => ({
  useQuery: () => [], useAction: () => async () => ({ ok: true, status: 200 }),
  useMutation: () => async () => null, useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
jest.mock("../../../../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => { throw new Error("Offline"); },
}));

const listings = { listingOf: () => undefined, loadListing: () => undefined };
function Slot({ host }: { host: FolderPageHost }) {
  return useAreasAppSlot(false, {
    host, listings, selected: "areas", onSelect: () => undefined, submit: async () => ({ ok: false, message: "Offline" }),
  });
}

function writer(workspaceId: string, save: () => Promise<null>): FolderPageHost {
  return {
    workspaceId, people: [], botOwnerHandle: "@quartz",
    source: {
      load: async (folder) => ({
        notes: folder === "areas" ? [{ path: "areas/pond/about.md", properties: { area: "true" } }] : [],
        complete: true,
      }),
      setProperties: save, setProperty: save,
    },
  };
}

afterEach(() => {
  close();
  forgetPageCache();
  rebuiltAreas.forced = null;
});

test("a pending area belongs only to the workspace that created it", async () => {
  rebuiltAreas.forced = true;
  setJobFoldersNow({ inbox: "inbox", archive: "archive", projects: "projects", areas: "areas", data: "data" });
  let finish!: (answer: null) => void;
  const pending = new Promise<null>((resolve) => { finish = resolve; });
  const first = jest.fn(() => pending);
  const second = jest.fn(async () => null);
  await show(Slot, { host: writer("first", first) });
  await press(one("areas-home-add"));
  await type("new-area-name", "Garden");
  await press(one("new-area-done"));
  expect(first).toHaveBeenCalledTimes(1);
  await show(Slot, { host: writer("second", second) });
  expect(words("areas-home")).toContain("Pond");
  expect(words("areas-home")).not.toContain("Garden");
  await act(async () => finish(null));
  expect(words("areas-home")).not.toContain("Garden");
  expect(second).not.toHaveBeenCalled();
});
