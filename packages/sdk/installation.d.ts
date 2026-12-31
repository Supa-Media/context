import type { AppManifest } from "./app.js";

export type InstallationRecord = {
  version: string;
  schemaVersion: number;
  indexes: Record<string, number>;
  bindings?: Record<string, string>;
};
export function installationRecord(app: AppManifest, saved?: unknown): InstallationRecord;
