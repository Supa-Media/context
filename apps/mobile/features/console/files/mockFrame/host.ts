/**
 * What a surface that can run live mocks provides: the sandbox's origin, the
 * open note's path, and a way to read a `.html` file the note embeds.
 *
 * A facet, as `diagramHost` is, so the decorations stay a pure function of the
 * state. A surface with no host (the phone's `WebView` editor, whose document
 * has no origin the sandbox's `frame-ancestors` can name; a build with no
 * sandbox configured) draws an ```` ```html-preview ```` fence as the still,
 * script-free preview it always was, and a `![[name.html]]` line as a gap that
 * says so.
 */

import { Facet } from "@codemirror/state";
import { sandboxOrigin } from "./bridge";

export interface MockHost {
  /** The sandbox Worker's origin, e.g. `https://context-embed.<subdomain>.workers.dev`. */
  readonly origin: string;
  /** The open note's path, for a bare `![[name.html]]` beside it. */
  readonly notePath: () => string | null;
  /** The text of a `.html` file the reader may open, or `null` when it is missing or held back. */
  readonly read: (path: string) => Promise<string | null>;
}

export const mockHost = Facet.define<MockHost, MockHost | null>({
  combine: (values) => values[0] ?? null,
});

/** The sandbox this build frames, from `EXPO_PUBLIC_EMBED_SANDBOX_ORIGIN`, or `null` when it names none (or a bad one). */
export function configuredSandboxOrigin(): string | null {
  return sandboxOrigin(process.env.EXPO_PUBLIC_EMBED_SANDBOX_ORIGIN);
}

/*
  Who reads a mock file. The file browser knows the workspace and holds the
  signed-in read (`readNote`); the editor three components down does not, and
  threading a prop through each of them for one reader is what this avoids.
  The file browser sets it while it is mounted; with none set, a file embed is
  a gap that says it could not be read.
*/
let reader: ((path: string) => Promise<string | null>) | null = null;

/** Set (or clear, with `null`) the reader file embeds go through. Returns a function that clears it if still set. */
export function setMockReader(next: ((path: string) => Promise<string | null>) | null): () => void {
  reader = next;
  return () => {
    if (reader === next) reader = null;
  };
}

/** Read a mock file through whoever is set, or `null`. */
export async function readMockFile(path: string): Promise<string | null> {
  if (reader === null) return null;
  try {
    return await reader(path);
  } catch {
    return null;
  }
}

/*
  The viewer's app theme, which a mock is drawn in (`data-theme` on its page's
  <html>, the kit's palettes). The live editor's stylesheet sets it from the
  palette it draws with (`liveEditorWeb/stylesheet.ts`), so every mock on the
  page follows the app; a mock already running is told by a message the kit
  listens for, and is never reloaded for it.
*/
export type MockTheme = "dark" | "light";
let theme: MockTheme = "dark";
const themeListeners = new Set<(next: MockTheme) => void>();

/** The theme a palette is: dark when its ground is dark. */
export function themeOfGround(ground: string): MockTheme {
  const hex = /^#([0-9a-f]{6})$/i.exec(ground.trim());
  if (hex === null) return "dark";
  const value = Number.parseInt(hex[1], 16);
  const luminance = 0.2126 * ((value >> 16) & 255) + 0.7152 * ((value >> 8) & 255) + 0.0722 * (value & 255);
  return luminance < 128 ? "dark" : "light";
}

export function mockTheme(): MockTheme {
  return theme;
}

/** Set the theme mocks are drawn in; mocks on the page are told when it changes. */
export function setMockTheme(next: MockTheme): void {
  if (next === theme) return;
  theme = next;
  for (const listener of themeListeners) listener(next);
}

/** Be told when the theme changes. Returns the unsubscribe. */
export function onMockTheme(listener: (next: MockTheme) => void): () => void {
  themeListeners.add(listener);
  return () => themeListeners.delete(listener);
}
