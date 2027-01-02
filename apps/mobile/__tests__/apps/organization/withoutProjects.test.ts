/** @jest-environment jsdom */
import { expect, jest, test } from "@jest/globals";
import { projectsOf } from "../../../../../packages/organization/screens/app/orgProjects";
import { projectNotesThroughGateway } from "../../../features/offline/gatewayFolderNotes";
jest.mock("../../../features/console/plugins/bundledApps", () => jest.requireActual("../../../features/console/plugins/noApps"));
jest.mock("../../../features/console/plugins/bundledScreens", () => jest.requireActual("../../../features/console/plugins/noScreens"));
test("the server is not asked for projects, and the org chart says there are none, not that they could not be read", async () => {
  const fetchImpl = jest.fn(async () => new Response());
  const notes = await projectNotesThroughGateway({ mcpEndpoint: "https://gateway.test/mcp", token: async () => "token", fetchImpl });
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(projectsOf(notes, [])).toEqual({ kind: "ready", of: new Map() });
});
