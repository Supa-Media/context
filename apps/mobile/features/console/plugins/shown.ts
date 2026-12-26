export function shown(words: string | undefined | null): string {
  const text = String(words ?? "");
  return text === "" ? text : text[0].toUpperCase() + text.slice(1);
}
