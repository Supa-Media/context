/** What a page link and a page's text say about it. Pure. */

/** The workspace a page link is in, or null for one that names none. */
export function workspaceOf(href: string): string | null {
  const found = /^(?:https?:\/\/[^/]+)?\/console\/@?([^/?#]+)/.exec(href);
  return found === null ? null : decodeURIComponent(found[1]!).toLowerCase();
}

/** Its first heading, or nothing: the name the page goes by. */
export function headingOf(text: string): string | undefined {
  const line = text.replace(/^---\n[\s\S]*?\n---\n/, "").split("\n").find((each) => each.trim() !== "");
  return line === undefined ? undefined : (/^#\s+(.+?)\s*#*$/.exec(line)?.[1] ?? undefined);
}
