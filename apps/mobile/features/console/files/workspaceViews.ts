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
export { DataFolderPage } from "./data/DataFolderPage";
export { NoteEditor } from "./noteEditor/NoteEditor";
export { ConflictResolver } from "./ConflictResolver";
export { LiveAgentMail } from "../mail/app/live/LiveAgentMail";
// The org's Office and Chart (`../organization/page/OrgSlot.tsx`).
export { OrgViews } from "../appDoors/organization/opened";
// The Organization app (`../organization/app/OrgAppSlot.tsx`).
export { OrgApp } from "../appDoors/organization/opened";
// The Tex chat, for the right panel and Agent Mail's Tex tile alike (`TexChatTabEntry`).
export { TexChatTab } from "../../tex/chat/TexChatTab";
// The Tex page draws the same parts as its chat.
export { TexPageBody } from "../../tex/page/TexPageBody";
// A meeting where a note would be, the table of them, and the panel's Meetings tab (`../../meetings/MeetingViewsEntry.tsx`).
export { MeetingPage, MeetingsListScreen, MeetingsTab, MeetingsTable } from "../../meetings/eitherViews";
// The rebuilt Meetings pages' parts in the first load's places, whose switch waits for them (`../../meetings/rebuiltViews.tsx`).
export * as meetingViews from "../../meetings/eitherViews";
// Not a view: what sends mail that waited, over the page's own calls, loaded only when some is waiting.
export { liveSender } from "../mail/app/live/mailSender";
// The drawer beside a note, which opens on nothing else (`../phoneShell/PhoneToolsEntry.tsx`).
export { PhoneTools } from "../phoneShell/PhoneTools";
// The older Mail page, for a person without the Agent Mail app (`../mail/page/MailPageEntry.tsx`).
export { MailPage } from "../mail/page/MailPage";
// A workspace's keys, on the vault's page and in the panel's Vault tab (`../vault/VaultListEntry.tsx`).
export { VaultList } from "../vault/VaultList";
