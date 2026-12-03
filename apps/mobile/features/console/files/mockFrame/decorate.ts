/**
 * The block decorations for live mocks, for `livePreview/decorations.ts`: each
 * ```` ```html-preview ```` fence, and each `![[name.html]]` line.
 *
 * Where a host provides the sandbox (`mockHost`), a fence runs live in it;
 * where none does, it is the still, script-free preview it always was
 * (`HtmlPreviewWidget`), and a file embed is left as its line of text.
 */

import type { EditorState, Range } from "@codemirror/state";
import { Decoration } from "@codemirror/view";
import { HtmlPreviewWidget, type HtmlPreview } from "../livePreview/htmlPreview";
import { mockEmbedLines, type MockEmbedLine } from "./embeds";
import { mockHost } from "./host";
import { MockFrameWidget, MockGapWidget } from "./widget";

/** The file embeds to draw now: none without a host. */
export function drawnMockEmbeds(state: EditorState, frontEnd: number): MockEmbedLine[] {
  const host = state.facet(mockHost);
  return host === null ? [] : mockEmbedLines(state, host.notePath(), frontEnd);
}

/** One block replacement per fence and per file embed. */
export function mockDecorations(state: EditorState, previews: readonly HtmlPreview[], embeds: readonly MockEmbedLine[]): Range<Decoration>[] {
  const host = state.facet(mockHost);
  const ranges: Range<Decoration>[] = [];
  for (const preview of previews) {
    const widget = host === null ? new HtmlPreviewWidget(preview.html, preview.height) : new MockFrameWidget("mock", { kind: "inline", html: preview.html }, host, preview.height);
    ranges.push(Decoration.replace({ widget, block: true }).range(preview.from, preview.to));
  }
  if (host === null) return ranges;
  for (const embed of embeds) {
    const widget = embed.path === null ? new MockGapWidget(embed.name) : new MockFrameWidget(embed.name, { kind: "file", path: embed.path }, host);
    ranges.push(Decoration.replace({ widget, block: true }).range(embed.from, embed.to));
  }
  return ranges;
}
