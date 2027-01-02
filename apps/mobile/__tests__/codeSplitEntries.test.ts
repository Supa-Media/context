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
jest.mock("../features/console/files/noteEditor/NoteEditor", () => ({ NoteEditor: function NoteEditor() {} }));
jest.mock("../features/console/settings/SettingsOverlay", () => ({ SettingsOverlay: function SettingsOverlay() {} }));
jest.mock("../features/console/map/live/ui/MapPage", () => ({ MapPage: function MapPage() {} }));
jest.mock("../features/console/files/data/DataFolderPage", () => ({ DataFolderPage: function DataFolderPage() {} }));
jest.mock("../features/console/files/ShareDialog", () => ({ ShareDialog: function ShareDialog() {} }));
jest.mock("../features/console/files/ConflictResolver", () => ({ ConflictResolver: function ConflictResolver() {} }));
jest.mock("../features/meetings/pages", () => ({
  MeetingsTab: function MeetingsTab() {},
  MeetingPage: function MeetingPage() {},
  MeetingsTable: function MeetingsTable() {},
  MeetingsListScreen: function MeetingsListScreen() {},
}));
jest.mock("../features/tex/chat/TexChatTab", () => ({ TexChatTab: function TexChatTab() {} }));
jest.mock("../features/agentSetup/AgentSetupOverlay", () => ({ AgentSetupOverlay: function AgentSetupOverlay() {} }));
jest.mock("../features/kitSheet/ComponentSheet", () => ({ ComponentSheet: function ComponentSheet() {} }));
jest.mock("../features/studio/CastStudio", () => ({ CastStudio: function CastStudio() {} }));
jest.mock("../features/workspace/CreateWorkspaceScreen", () => ({ CreateWorkspaceScreen: function CreateWorkspaceScreen() {} }));
jest.mock("../features/onboarding/WelcomeScreen", () => ({ WelcomeScreen: function WelcomeScreen() {} }));
jest.mock("../features/vault/VaultLinkScreen", () => ({ VaultLinkScreen: function VaultLinkScreen() {} }));
jest.mock("../features/consent/ConsentScreen", () => ({ ConsentScreen: function ConsentScreen() {} }));
jest.mock("../features/console/google/GoogleCallbackScreen", () => ({ GoogleCallbackScreen: function GoogleCallbackScreen() {} }));

jest.mock("../features/console/emoji/AddEmojiDialog", () => ({ AddEmojiDialog: function AddEmojiDialog() {} }));
jest.mock("../features/console/home/PhoneHome", () => ({ PhoneHome: function PhoneHome() {} }));
jest.mock("../features/console/home/PhoneInbox", () => ({ PhoneInbox: function PhoneInbox() {} }));

import * as AdminPaneEntry from "../features/admin/AdminPaneEntry";
import * as AdminPaneModule from "../features/admin/AdminPane";
import * as StaffConsoleModule from "../features/admin/console/StaffConsole";
import * as FixtureScreenEntry from "../features/e2e/FixtureScreenEntry";
import * as FixtureScreenModule from "../features/e2e/FixtureScreen";
import * as FolderPageEntry from "../features/console/files/folderPage/FolderPageEntry";
import * as FolderPageModule from "../features/console/files/folderPage/FolderPage";
import * as LiveEditorEntry from "../features/console/files/LiveEditor.web";
import * as LiveEditorModule from "../features/console/files/liveEditorWeb/LiveEditor.web";
import * as NoteEditorEntry from "../features/console/files/NoteEditor";
import * as NoteEditorModule from "../features/console/files/noteEditor/NoteEditor";
import * as SettingsOverlayEntry from "../features/console/settings/SettingsOverlayEntry";
import * as OrganizationFolderEntry from "../../../packages/organization/screens/settings/OrganizationFolderEntry";
import * as OrganizationFolderModule from "../../../packages/organization/screens/settings/OrganizationFolder";
import * as SettingsOverlayModule from "../features/console/settings/SettingsOverlay";
import * as MapPageEntry from "../features/console/map/live/ui/MapPageEntry";
import * as MapPageModule from "../features/console/map/live/ui/MapPage";
import * as DataFolderPageEntry from "../features/console/files/data/DataFolderPageEntry";
import * as DataFolderPageModule from "../features/console/files/data/DataFolderPage";
import * as ShareDialogEntry from "../features/console/files/shareDialog/ShareDialogEntry";
import * as ShareDialogModule from "../features/console/files/ShareDialog";
import * as ConflictResolverEntry from "../features/console/files/ConflictResolverEntry";
import * as ConflictResolverModule from "../features/console/files/ConflictResolver";
import * as MeetingsTabEntry from "../features/console/aside/MeetingsTabEntry";
import * as VaultListEntry from "../features/console/vault/VaultListEntry";
import * as VaultListModule from "../features/console/vault/VaultList";
import * as MeetingViews from "../features/meetings/pages";
import * as MeetingViewsEntry from "../features/meetings/MeetingViewsEntry";
import * as TexChatTabEntry from "../features/tex/chat/TexChatTabEntry";
import * as TexChatTabModule from "../features/tex/chat/TexChatTab";
import * as AgentSetupOverlayEntry from "../features/agentSetup/AgentSetupOverlayEntry";
import * as AgentSetupOverlayModule from "../features/agentSetup/AgentSetupOverlay";
import * as ComponentSheetEntry from "../features/kitSheet/ComponentSheetEntry";
import * as ComponentSheetModule from "../features/kitSheet/ComponentSheet";
import * as CastStudioEntry from "../features/studio/CastStudioEntry";
import * as CastStudioModule from "../features/studio/CastStudio";
import * as CreateWorkspaceEntry from "../features/workspace/CreateWorkspaceEntry";
import * as CreateWorkspaceModule from "../features/workspace/CreateWorkspaceScreen";
import * as WelcomeEntry from "../features/onboarding/WelcomeEntry";
import * as WelcomeScreenModule from "../features/onboarding/WelcomeScreen";
import * as VaultLinkEntry from "../features/vault/VaultLinkEntry";
import * as VaultLinkScreenModule from "../features/vault/VaultLinkScreen";
import * as ConsentEntry from "../features/consent/ConsentEntry";
import * as ConsentScreenModule from "../features/consent/ConsentScreen";
import * as GoogleCallbackEntry from "../features/console/google/GoogleCallbackEntry";
import * as GoogleCallbackScreenModule from "../features/console/google/GoogleCallbackScreen";

import * as AddEmojiDialogEntry from "../features/console/emoji/AddEmojiDialogEntry";
import * as AddEmojiDialogModule from "../features/console/emoji/AddEmojiDialog";
import * as HomeViewsEntry from "../features/console/home/HomeViewsEntry";
import * as PhoneHomeModule from "../features/console/home/PhoneHome";
import * as PhoneInboxModule from "../features/console/home/PhoneInbox";

describe("code split entries with the flag off", () => {
  it("leaves the flag off by default", () => {
    expect(process.env.EXPO_PUBLIC_CODE_SPLIT).toBeUndefined();
  });

  it("hands the emoji provider the same dialog as before", () => {
    expect(AddEmojiDialogEntry.AddEmojiDialog).toBe(AddEmojiDialogModule.AddEmojiDialog);
  });

  it("hands a visitor on a phone the same Home and Inbox as before", () => {
    expect(HomeViewsEntry.PhoneHome).toBe(PhoneHomeModule.PhoneHome);
    expect(HomeViewsEntry.PhoneInbox).toBe(PhoneInboxModule.PhoneInbox);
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

  it("hands note views, the shared note page and the collaboration fixture the same note editor as before", () => {
    expect(NoteEditorEntry.NoteEditor).toBe(NoteEditorModule.NoteEditor);
  });

  it("hands the console sheets the same Settings overlay as before", () => {
    expect(SettingsOverlayEntry.SettingsOverlay).toBe(SettingsOverlayModule.SettingsOverlay);
    expect(OrganizationFolderEntry.OrganizationFolder).toBe(OrganizationFolderModule.OrganizationFolder);
  });

  it("hands note views the same live map page as before", () => {
    expect(MapPageEntry.MapPage).toBe(MapPageModule.MapPage);
  });

  it("hands the folder view the same data folder page as before", () => {
    expect(DataFolderPageEntry.DataFolderPage).toBe(DataFolderPageModule.DataFolderPage);
  });

  it("hands the live share dialog the same share dialog as before", () => {
    expect(ShareDialogEntry.ShareDialog).toBe(ShareDialogModule.ShareDialog);
  });

  it("hands the aside the same Meetings tab as before", () => {
    expect(MeetingsTabEntry.MeetingsTab).toBe(MeetingViews.MeetingsTab);
    expect(TexChatTabEntry.TexChatTab).toBe(TexChatTabModule.TexChatTab);
  });

  it("hands the vault's page and tab the same key list as before", () => {
    expect(VaultListEntry.VaultList).toBe(VaultListModule.VaultList);
  });

  it("hands a meeting the same page and tables as before", () => {
    expect(MeetingViewsEntry.MeetingPage).toBe(MeetingViews.MeetingPage);
    expect(MeetingViewsEntry.MeetingsTable).toBe(MeetingViews.MeetingsTable);
    expect(MeetingViewsEntry.MeetingsListScreen).toBe(MeetingViews.MeetingsListScreen);
  });

  it("hands the new workspace route the same pages as before", () => {
    expect(CreateWorkspaceEntry.CreateWorkspaceScreen).toBe(CreateWorkspaceModule.CreateWorkspaceScreen);
  });

  it("hands the first run the same page as before", () => {
    expect(WelcomeEntry.WelcomeScreen).toBe(WelcomeScreenModule.WelcomeScreen);
  });

  it("hands a vault link the same page as before", () => {
    expect(VaultLinkEntry.VaultLinkScreen).toBe(VaultLinkScreenModule.VaultLinkScreen);
  });

  it("hands the consent route the same page as before", () => {
    expect(ConsentEntry.ConsentScreen).toBe(ConsentScreenModule.ConsentScreen);
  });

  it("hands Google's way back the same page as before", () => {
    expect(GoogleCallbackEntry.GoogleCallbackScreen).toBe(GoogleCallbackScreenModule.GoogleCallbackScreen);
  });

  it("hands a demo note's play button the same studio as before", () => {
    expect(CastStudioEntry.CastStudio).toBe(CastStudioModule.CastStudio);
  });

  it("hands the kit preview route the same component sheet as before", () => {
    expect(ComponentSheetEntry.ComponentSheet).toBe(ComponentSheetModule.ComponentSheet);
  });

  it("hands the console sheets the same guided setup as before", () => {
    expect(AgentSetupOverlayEntry.AgentSetupOverlay).toBe(AgentSetupOverlayModule.AgentSetupOverlay);
  });

  it("hands note views the same conflict view as before", () => {
    expect(ConflictResolverEntry.ConflictResolver).toBe(ConflictResolverModule.ConflictResolver);
  });
});
