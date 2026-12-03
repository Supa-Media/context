/**
 * Whether a line is one `![[name.html]]` embed and nothing else, and the name.
 * On its own, with no imports, so the image rows can ask it too: such a line
 * is a live mock, never a broken picture.
 */

const LINE = /^\s{0,3}!\[\[([^\]\n|#]+\.html)(?:#[^\]\n|]*)?(?:\|[^\]\n]*)?\]\]\s*$/i;

/** The name a line embeds, when the line is one `.html` embed and nothing else. */
export function mockEmbedName(text: string): string | null {
  const match = LINE.exec(text);
  return match === null ? null : match[1].trim();
}
