import { File } from "expo-file-system";
import type { SharedFile } from "./shared";

const opened = (path: string) => new File(path.startsWith("file://") ? path : "file://" + path);

export async function fileBytes({ path, size }: SharedFile): Promise<ArrayBuffer> {
  if (!/^(file:\/\/)?\//.test(path)) throw new Error("Expected a local file.");
  const file = opened(path);
  // The file may have changed since the share sheet measured it.
  if (size === null || file.size !== size) throw new Error("The shared file changed.");
  return file.arrayBuffer();
}

/** The share extension copies each file into the app's shared folder, and nothing else ever removes it. */
export function dropCopy({ path }: SharedFile): void {
  if (!/^(file:\/\/)?\/.*\/Containers\/Shared\/AppGroup\/[^/]+\/[^/]+$/.test(path) || /(^|\/)\.\.?(\/|$)|%2e|%2f/i.test(path)) return;
  try { opened(path).delete(); } catch { /* Already gone. */ }
}
