/** @jest-environment jsdom */
import { expect, jest, test } from "@jest/globals";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server.node";
import SharedRoute from "../app/(app)/(workspace)/console/shared";

const mockData = { demo: false, contexts: [{ id: "team", kind: "shared" }, { id: "me", kind: "personal" }] };
const mockParams = { computers: "1", note: "" };
jest.mock("expo-router", () => ({ useLocalSearchParams: () => mockParams, useRouter: () => ({}) }));
jest.mock("../features/console/ConsoleDataContext", () => ({ useConsoleData: () => mockData }));
jest.mock("../features/console/shared/SharedPane", () => ({
  meLabel: () => "me",
  SharedPane: ({ onComputers }: { onComputers?: () => void }) => (onComputers ? "inbox with computers" : "inbox"),
}));
jest.mock("../features/console/shared/DeviceNotes", () => ({
  DeviceNotes: ({ workspaces }: { workspaces: { id: string }[] }) => workspaces.map((item) => item.id).join(","),
}));
test("the shared inbox deep link shows shared workspaces only, respects existing note links and skips demo sessions", () => {
  const render = () => renderToStaticMarkup(createElement(SharedRoute));
  expect(render()).toBe("team");
  mockParams.note = "test";
  expect(render()).toBe("inbox with computers");
  mockParams.note = "";
  mockData.demo = true;
  expect(render()).toBe("inbox");
});
