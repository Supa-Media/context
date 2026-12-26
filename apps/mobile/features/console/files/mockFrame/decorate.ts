/**
 * The block decorations for live mocks, for `livePreview/decorations.ts`: each
 * ```` ```html-preview ```` fence, and each `![[name.html]]` line.
 *
 * Where a host provides the sandbox (`mockHost`), a fence runs live in it, with
 * its pinned comments (`pins.ts`); where none does, it is the still,
 * script-free preview it always was (`HtmlPreviewWidget`), and a file embed is
 * left as its line of text.
 *
 * A note that was received rather than written (`received.ts`) is always drawn
 * still, both kinds, whatever the host provides.
 */

import type { EditorState, Range } from "@codemirror/state";
import { Decoration } from "@codemirror/view";
import { htmlFences } from "@context/shared/src/htmlMocks.cjs";
import { commentHost } from "../comments/extension";
import { HtmlPreviewWidget, type HtmlPreview } from "../livePreview/htmlPreview";
import { mockEmbedLines, type MockEmbedLine } from "./embeds";
import { mockHost } from "./host";
import { pinViews } from "./pinModel";
import { drawnStill } from "./received";
import { MockFrameWidget, MockGapWidget, StillMockWidget, type MockPins } from "./widget";

/** The file embeds to draw now: none without a host. */
export function drawnMockEmbeds(state: EditorState, frontEnd: number): MockEmbedLine[] {
  const host = state.facet(mockHost);
  return host === null ? [] : mockEmbedLines(state, host.notePath(), frontEnd);
}

/**
 * The name pins call an inline fence by: `inline:N`, its place among the note's closed html-preview fences, counted
 * the way the gateway counts them (`htmlFences`), so a pin an agent made lands on the same fence here.
 */
function inlineName(fences: ReturnType<typeof htmlFences>, from: number): string | null {
  const fence = fences.find((one) => one.closed && one.from <= from && from < one.to);
  return fence === undefined ? null : `inline:${fence.index}`;
}

/** One block replacement per fence and per file embed. */
export function mockDecorations(state: EditorState, previews: readonly HtmlPreview[], embeds: readonly MockEmbedLine[]): Range<Decoration>[] {
  const host = state.facet(mockHost);
  const ranges: Range<Decoration>[] = [];
  const text = host === null || previews.length + embeds.length === 0 ? "" : state.doc.toString();
  const still = drawnStill(text);
  const fences = host === null || previews.length === 0 ? [] : htmlFences(text);
  const canPin = !state.readOnly && state.facet(commentHost).author() !== null;
  const pinned = (embed: string | null): MockPins | undefined => (embed === null ? undefined : { embed, pins: pinViews(text, embed), canPin });
  for (const preview of previews) {
    const widget =
      host === null || still
        ? new HtmlPreviewWidget(preview.html, preview.height)
        : new MockFrameWidget("mock", { kind: "inline", html: preview.html }, host, preview.height, pinned(inlineName(fences, preview.from)), preview.device ?? null);
    ranges.push(Decoration.replace({ widget, block: true }).range(preview.from, preview.to));
  }
  if (host === null) return ranges;
  for (const embed of embeds) {
    const widget = embed.path === null ? new MockGapWidget(embed.name) : still ? new StillMockWidget(embed.path, host) : new MockFrameWidget(embed.name, { kind: "file", path: embed.path }, host, undefined, pinned(embed.name), embed.device);
    ranges.push(Decoration.replace({ widget, block: true }).range(embed.from, embed.to));
  }
  return ranges;
}
