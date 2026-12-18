/**
 * With `EXPO_PUBLIC_CODE_SPLIT` off (the default, and every shipped build
 * until the flag is turned on), each split call site is the very component it
 * was before: the code split changes nothing (projects/app-code-split, S3).
 *
 * The console modules are stand-ins: what is checked is which module the
 * entry hands over, not the console itself.
 */
import { describe, expect, it, jest } from "@jest/globals";

jest.mock("../features/admin/AdminPane", () => ({ AdminPane: function AdminPane() {} }));
jest.mock("../features/admin/console/StaffConsole", () => ({ StaffConsole: function StaffConsole() {} }));

import * as AdminPaneEntry from "../features/admin/AdminPaneEntry";
import * as AdminPaneModule from "../features/admin/AdminPane";
import * as StaffConsoleModule from "../features/admin/console/StaffConsole";

describe("code split entries with the flag off", () => {
  it("leaves the flag off by default", () => {
    expect(process.env.EXPO_PUBLIC_CODE_SPLIT).toBeUndefined();
  });

  it("hands the admin routes the same staff console and pane as before", () => {
    expect(AdminPaneEntry.StaffConsole).toBe(StaffConsoleModule.StaffConsole);
    expect(AdminPaneEntry.AdminPane).toBe(AdminPaneModule.AdminPane);
  });
});
