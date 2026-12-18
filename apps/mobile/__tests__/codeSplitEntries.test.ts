/**
 * With `EXPO_PUBLIC_CODE_SPLIT` off (the default, and every shipped build
 * until the flag is turned on), each split call site is the very component it
 * was before: the code split changes nothing (projects/app-code-split, S3).
 *
 * The split modules are stand-ins: what is checked is which module the
 * entry hands over, not the module itself.
 */
import { describe, expect, it, jest } from "@jest/globals";

jest.mock("../features/admin/AdminPane", () => ({ AdminPane: function AdminPane() {} }));
jest.mock("../features/admin/console/StaffConsole", () => ({ StaffConsole: function StaffConsole() {} }));
jest.mock("../features/e2e/FixtureScreen", () => ({ FixtureScreen: function FixtureScreen() {} }));
jest.mock("../features/console/files/folderPage/FolderPage", () => ({ FolderPage: function FolderPage() {} }));
jest.mock("../features/console/files/liveEditorWeb/LiveEditor.web", () => ({ LiveEditor: function LiveEditor() {} }));

import * as AdminPaneEntry from "../features/admin/AdminPaneEntry";
import * as AdminPaneModule from "../features/admin/AdminPane";
import * as StaffConsoleModule from "../features/admin/console/StaffConsole";
import * as FixtureScreenEntry from "../features/e2e/FixtureScreenEntry";
import * as FixtureScreenModule from "../features/e2e/FixtureScreen";
import * as FolderPageEntry from "../features/console/files/folderPage/FolderPageEntry";
import * as FolderPageModule from "../features/console/files/folderPage/FolderPage";
import * as LiveEditorEntry from "../features/console/files/LiveEditor.web";
import * as LiveEditorModule from "../features/console/files/liveEditorWeb/LiveEditor.web";

describe("code split entries with the flag off", () => {
  it("leaves the flag off by default", () => {
    expect(process.env.EXPO_PUBLIC_CODE_SPLIT).toBeUndefined();
  });

  it("hands the admin routes the same staff console and pane as before", () => {
    expect(AdminPaneEntry.StaffConsole).toBe(StaffConsoleModule.StaffConsole);
    expect(AdminPaneEntry.AdminPane).toBe(AdminPaneModule.AdminPane);
  });

  it("hands the e2e fixture route the same fixture screen as before", () => {
    expect(FixtureScreenEntry.FixtureScreen).toBe(FixtureScreenModule.FixtureScreen);
  });

  it("hands folder views the same folder page as before", () => {
    expect(FolderPageEntry.FolderPage).toBe(FolderPageModule.FolderPage);
  });

  it("hands note views the same web editor as before", () => {
    expect(LiveEditorEntry.LiveEditor).toBe(LiveEditorModule.LiveEditor);
  });
});
