import type { AppManifest } from "./app.js";

type IndexRequest = Readonly<{ app: string; index: string; version: number }>;
export const INDEX_ROWS: 2000;
export const INDEX_BYTES: number;
export const INDEX_PATH: "/files/index";
export function workspaceIndex(app: AppManifest, id: string): Readonly<{
  request: IndexRequest;
  read(send: (path: string, request: IndexRequest) => Promise<{ status: number; body: unknown } | null>): Promise<unknown[] | null>;
}>;
