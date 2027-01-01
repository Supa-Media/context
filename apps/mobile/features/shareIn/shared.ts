export interface SharedFile {
  path: string;
  name: string;
  type: string;
  size: number | null;
}

export interface Shared {
  text: string | null;
  link: { url: string; title: string } | null;
  files: SharedFile[];
  omitted?: number;
}

function record(input: unknown): input is Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input);
}

function unpack(input: unknown): Record<string, unknown> | null {
  try {
    const value: unknown = typeof input === "string" ? JSON.parse(input) : input;
    return record(value) ? value : null;
  } catch {
    return null;
  }
}

function words(input: unknown): string {
  return typeof input === "string" ? input.trim() : "";
}

function address(input: unknown): string | null {
  const url = words(input);
  if (!/^https?:\/\/\S+$/i.test(url)) return null;
  try {
    return new URL(url).hostname ? url : null;
  } catch {
    return null;
  }
}

function page(entries: unknown): Shared["link"] {
  if (!Array.isArray(entries)) return null;
  for (const entry of entries) {
    if (!record(entry)) continue;
    const url = address(entry.url);
    if (url) return { url, title: words(unpack(entry.meta)?.title) };
  }
  return null;
}

export function sharedFrom(said: unknown): Shared | null {
  const item = unpack(said);
  if (!item) return null;
  const text = words(item.text) || null;
  const url = address(text);
  const link = page(item.weburls) ?? (url ? { url, title: "" } : null);
  const files: SharedFile[] = [];
  let omitted = 0;
  if (Array.isArray(item.files)) {
    for (const file of item.files) {
      if (!record(file)) continue;
      if (!words(file.path)) {
        if (words(file.fileName)) omitted++;
        continue;
      }
      if (files.length >= 20) {
        omitted++;
        continue;
      }
      const size = file.fileSize;
      files.push({
        path: words(file.path),
        name: words(file.fileName),
        type: words(file.mimeType).toLowerCase(),
        size: typeof size === "number" && Number.isSafeInteger(size) && size >= 0 ? size : null,
      });
    }
  }
  if (!text && !link && files.length === 0) return null;
  return { text: text === link?.url ? null : text, link, files, ...(omitted ? { omitted } : {}) };
}

/** Untrusted page titles occupy exactly one heading and cannot add Markdown of their own. */
function plainTitle(title: string): string {
  return title.trim().replace(/\s+/g, " ").replace(/[\\`*_{}[\]()<>#+.!|~=&$^-]/g, "\\$&");
}

export function sharedNote(shared: Shared, pictures: string[], texts: string[] = []): string {
  const parts = ["# " + plainTitle(shared.link?.title ?? "")];
  if (shared.link) parts.push(shared.link.url);
  if (shared.text) parts.push(shared.text);
  parts.push(...texts, ...pictures.map((target) => `![[${target}]]`));
  return parts.join("\n\n") + "\n";
}
