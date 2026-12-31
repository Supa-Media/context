import type { AppManifest } from "./app.js";
export type AppPresentation = Pick<AppManifest, "id" | "name" | "version" | "actions" | "ui">;
type SettingsRow = { id: string; name: string; version: string; description: string; offMeans: string; surfaces: string[]; tools: string[]; defaultEnabled: boolean };
export type Binding = Readonly<{ app: string; view: string }>;
export function settingsFor(app: AppPresentation): SettingsRow[];
export function registerUI(apps: readonly AppPresentation[]): Readonly<{
  settings: SettingsRow[];
  folder(role: string): Binding | undefined;
  surface(app: string, id: string): Binding | undefined;
}>;
