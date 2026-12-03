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
