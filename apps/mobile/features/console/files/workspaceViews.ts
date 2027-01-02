/**
 * The views that open a folder or a note, as one chunk: the folder page, the
 * data folder's pages, the note editor and the conflict view, and Agent Mail,
 * which opens pages and bots' files in the same editor (`AgentMailPage`).
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on, each is lazy-loaded from this one module
 * (`FolderPageEntry`, `DataFolderPageEntry`, `NoteEditor`,
 * `ConflictResolverEntry`), so they share a single chunk. They all reach the
 * web Live Preview editor, CodeMirror, sheets, comments and the data views.
 * Expo's web export moves any module two lazy chunks share into `__common`,
 * which every first load fetches (`@expo/metro-config` serializeChunks), so
 * as separate chunks that shared code would load up front again.
 * Projects/app-code-split, S3.
 */
export { FolderPage } from "./folderPage/FolderPage";
// The Areas app (`./folderPage/areas/app/AreasAppSlot.tsx`).
export { WorkspaceAreas } from "./folderPage/AreasPage";
export { DataFolderPage } from "./data/DataFolderPage";
export { NoteEditor } from "./noteEditor/NoteEditor";
export { ConflictResolver } from "./ConflictResolver";
export { LiveAgentMail } from "../appDoors/mail/opened";
// The org's Office and Chart (`../../../../../packages/organization/screens/page/OrgSlot.tsx`).
export { OrgViews } from "../appDoors/organization/opened";
// The Organization app (`../../../../../packages/organization/screens/app/OrgAppSlot.tsx`).
export { OrgApp } from "../appDoors/organization/opened";
// The Tex chat, for the right panel and Agent Mail's Tex tile alike (`TexChatTabEntry`).
export { TexChatTab } from "../../tex/chat/TexChatTab";
// The Tex page draws the same parts as its chat.
export { TexPageBody } from "../../tex/page/TexPageBody";
// A meeting where a note would be, the table of them, and the panel's Meetings tab (`../../meetings/MeetingViewsEntry.tsx`).
export { MeetingPage, MeetingsListScreen, MeetingsTab, MeetingsTable } from "../../meetings/pages";
// Not a view: what sends mail that waited, over the page's own calls, loaded only when some is waiting.
export { liveSender } from "../appDoors/mail/sender";
// The drawer beside a note, which opens on nothing else (`../phoneShell/PhoneToolsEntry.tsx`).
export { PhoneTools } from "../phoneShell/PhoneTools";
// The older Mail page, for a person without the Agent Mail app (`../../../../../packages/mail/screens/page/MailPageEntry.tsx`).
export { MailPage } from "../appDoors/mail/opened";
// A workspace's keys, on the vault's page and in the panel's Vault tab (`../vault/VaultListEntry.tsx`).
export { VaultList } from "../vault/VaultList";
