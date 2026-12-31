/** @jest-environment jsdom */
/** Which workspaces the ordinary window reads from this Mac, and which it asks the cloud for (SUPA-544). */
import { afterEach, expect, jest, test } from "@jest/globals";
jest.mock("react-native", () => ({ Platform: { OS: "web" } }));
const mockHost: { desktop: unknown } = { desktop: null };
jest.mock("@context/desktop-bridge", () => ({ getDesktopBridge: () => mockHost.desktop }));
import { cloudIdOf } from "../features/console/cloudId";
import { localNotesFor } from "../features/console/files/device/localNotesDoor";

const door = async () => ({ ok: true as const, value: [] });
const mac = (localNotes?: unknown, platform = "macos") => { mockHost.desktop = { isDesktop: true, shell: { app: "context-desktop", platform }, localNotes }; };
afterEach(() => { mockHost.desktop = null; });

test("only the owner's local workspace, in a Mac app that has the door", () => {
  mac(door);
  expect(localNotesFor({ hosting: "local", role: "owner" })).toBe(door);
  expect(localNotesFor({ hosting: "local", role: "editor" })).toBeUndefined();
  expect(localNotesFor({ hosting: undefined, role: "owner" })).toBeUndefined();
  expect(localNotesFor(null)).toBeUndefined();
  mac(undefined);
  expect(localNotesFor({ hosting: "local", role: "owner" })).toBeUndefined();
  mac(door, "linux");
  expect(localNotesFor({ hosting: "local", role: "owner" })).toBeUndefined();
  mockHost.desktop = null;
  expect(localNotesFor({ hosting: "local", role: "owner" })).toBeUndefined();
});

test("a local workspace has no id for the cloud, whoever is looking", () => {
  expect(cloudIdOf({ id: "w1", hosting: "local" })).toBeNull();
  expect(cloudIdOf({ id: "w1", hosting: undefined })).toBe("w1");
  expect(cloudIdOf(undefined)).toBeNull();
});
