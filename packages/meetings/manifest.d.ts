import type { AppManifest } from "../sdk/app.js";

export type MeetingsView = "all" | "tab" | "meeting" | "note" | "over";
export const meetingsApp: AppManifest<MeetingsView>;
