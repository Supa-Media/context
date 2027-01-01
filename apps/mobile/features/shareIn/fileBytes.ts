import { File } from "expo-file-system";
import type { SharedFile } from "./shared";

export async function fileBytes({ path, size }: SharedFile): Promise<ArrayBuffer> {
  if (!/^(file:\/\/)?\//.test(path)) throw new Error("Expected a local file.");
  const file = new File(path.startsWith("file://") ? path : "file://" + path);
  // The file may have changed since the share sheet measured it.
  if (size === null || file.size !== size) throw new Error("The shared file changed.");
  return file.arrayBuffer();
}
