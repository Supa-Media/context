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
jest.mock("../features/console/aside/MeetingsTab", () => ({ MeetingsTab: function MeetingsTab() {} }));
jest.mock("../features/tex/chat/TexChatTab", () => ({ TexChatTab: function TexChatTab() {} }));
jest.mock("../features/kitSheet/ComponentSheet", () => ({ ComponentSheet: function ComponentSheet() {} }));

jest.mock("../features/console/home/PhoneInbox", () => ({ PhoneInbox: function PhoneInbox() {} }));
jest.mock("../features/console/home/PhoneFolderHead", () => ({ PhoneFolderHead: function PhoneFolderHead() {}, PhoneFolderButtons: function PhoneFolderButtons() {} }));
jest.mock("../features/console/phoneShell/PhoneFiles", () => ({ PhoneFiles: function PhoneFiles() {} }));
jest.mock("../features/console/phoneShell/PhoneYou", () => ({ PhoneYou: function PhoneYou() {} }));
jest.mock("../features/console/phoneShell/PhoneNoteMenu", () => ({ PhoneNoteMenu: function PhoneNoteMenu() {} }));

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
import * as MeetingsTabModule from "../features/console/aside/MeetingsTab";
import * as TexChatTabEntry from "../features/tex/chat/TexChatTabEntry";
import * as TexChatTabModule from "../features/tex/chat/TexChatTab";
import * as ComponentSheetEntry from "../features/kitSheet/ComponentSheetEntry";
import * as ComponentSheetModule from "../features/kitSheet/ComponentSheet";

import * as PhoneInboxEntry from "../features/console/home/PhoneInboxEntry";
import * as PhoneInboxModule from "../features/console/home/PhoneInbox";
import * as PhoneFolderHeadModule from "../features/console/home/PhoneFolderHead";
import * as PhoneViewsEntry from "../features/console/phoneShell/PhoneViewsEntry";
import * as PhoneFilesModule from "../features/console/phoneShell/PhoneFiles";
import * as PhoneYouModule from "../features/console/phoneShell/PhoneYou";
import * as PhoneNoteMenuModule from "../features/console/phoneShell/PhoneNoteMenu";

describe("code split entries with the flag off", () => {
  it("leaves the flag off by default", () => {
    expect(process.env.EXPO_PUBLIC_CODE_SPLIT).toBeUndefined();
  });

  it("hands the phone the same Inbox, folder head, Files drawer, You page and note menu as before", () => {
    expect(PhoneInboxEntry.PhoneInbox).toBe(PhoneInboxModule.PhoneInbox);
    expect(PhoneViewsEntry.PhoneFolderHead).toBe(PhoneFolderHeadModule.PhoneFolderHead);
    expect(PhoneViewsEntry.PhoneFolderButtons).toBe(PhoneFolderHeadModule.PhoneFolderButtons);
    expect(PhoneViewsEntry.PhoneFiles).toBe(PhoneFilesModule.PhoneFiles);
    expect(PhoneViewsEntry.PhoneYou).toBe(PhoneYouModule.PhoneYou);
    expect(PhoneViewsEntry.PhoneNoteMenu).toBe(PhoneNoteMenuModule.PhoneNoteMenu);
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
    expect(MeetingsTabEntry.MeetingsTab).toBe(MeetingsTabModule.MeetingsTab);
    expect(TexChatTabEntry.TexChatTab).toBe(TexChatTabModule.TexChatTab);
  });

  it("hands the kit preview route the same component sheet as before", () => {
    expect(ComponentSheetEntry.ComponentSheet).toBe(ComponentSheetModule.ComponentSheet);
  });

  it("hands note views the same conflict view as before", () => {
    expect(ConflictResolverEntry.ConflictResolver).toBe(ConflictResolverModule.ConflictResolver);
  });
});
