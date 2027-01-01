import { sharedNote, type Shared, type SharedFile } from "./shared";

export interface ShareDoor {
  bytes(file: SharedFile): Promise<ArrayBuffer>;
  /** Forget the share extension's own copy of the file, saved or not. */
  drop?(file: SharedFile): void;
  store(image: { bytes: ArrayBuffer; contentType: string }): Promise<{ target: string } | { error: string }>;
  make(text: string): Promise<boolean>;
  say(words: string): void;
}

const RETRY = "What you shared wasn't saved. Share it again.";
const UNSUPPORTED = "Context can save pictures, links and text. That file wasn't saved.";

function kindOf(file: SharedFile): "picture" | "text" | null {
  if (file.size === null || !Number.isSafeInteger(file.size) || file.size <= 0) return null;
  if (/\.svgz?$/i.test(file.name) || /\.svgz?$/i.test(file.path) || file.type.includes("svg")) return null;
  if (/^image\/[a-z0-9.+-]+$/.test(file.type)) return file.size <= 25 * 1024 * 1024 ? "picture" : null;
  // The share extension falls back to octet-stream when iOS has no MIME type for Markdown.
  const markdown = file.type === "application/octet-stream" && /\.(md|markdown)$/i.test(file.name);
  if (markdown || /^text\/(plain|markdown|x-markdown)$/.test(file.type)) return file.size <= 200_000 ? "text" : null;
  return null;
}

export async function saveShare(shared: Shared | null, door: ShareDoor): Promise<void> {
  if (!shared) return door.say(RETRY);
  const pictures: string[] = [];
  const texts: string[] = [];
  let reason = UNSUPPORTED;
  let saving = false;
  // Read one at a time so a share of many photos holds only one photo in memory.
  for (const file of shared.files) {
    const kind = kindOf(file);
    if (!kind) {
      door.drop?.(file);
      continue;
    }
    if (!saving) door.say("Saving what you shared.");
    saving = true;
    try {
      const bytes = await door.bytes(file);
      if (!bytes.byteLength || bytes.byteLength > file.size!) {
        reason = RETRY;
        continue;
      }
      if (kind === "picture") {
        const result = await door.store({ bytes, contentType: file.type });
        if ("error" in result) reason = result.error;
        else pictures.push(result.target);
      } else {
        const text = new TextDecoder().decode(bytes).trim();
        if (text) texts.push(text);
        else reason = RETRY;
      }
    } catch {
      reason = RETRY;
    } finally {
      door.drop?.(file);
    }
  }
  if (!shared.text && !shared.link && !pictures.length && !texts.length) return door.say(reason);
  try {
    if (!(await door.make(sharedNote(shared, pictures, texts)))) return door.say(RETRY);
  } catch {
    return door.say(RETRY);
  }
  const lost = shared.files.length + (shared.omitted ?? 0) - pictures.length - texts.length;
  if (lost > 0) door.say(lost === 1 ? "One file wasn't saved." : `${lost} files weren't saved.`);
}
