/**
 * How much of a transcript one summary request carries, `src/transcriptBudget.js`.
 *
 * An unbounded prompt fails only on the longest meeting somebody ever records. The head and the tail are kept, the
 * middle is left out, and the text says so: cut in silence, a model would summarise a meeting that seems to end early.
 */

import { DEFAULT_TRANSCRIPT_BUDGET, budgetTranscript } from "../src/transcriptBudget.js";

/** A transcript long enough to blow any sane budget. */
function longTranscript(turns = 4000) {
  return Array.from({ length: turns }, (_, i) =>
    `**[00:00] Attendee** — ${i === 0 ? "OPENING MARKER the meeting begins" : i === turns - 1 ? "CLOSING MARKER the meeting ends" : `filler line number ${i} about the roadmap`}`).join("\n");
}

export function runTranscriptBudgetChecks(check) {
  const rendered = longTranscript();
  check("the fixture really is oversized", rendered.length > DEFAULT_TRANSCRIPT_BUDGET * 2);

  const trimmed = budgetTranscript(rendered);
  check("a long transcript is trimmed to the budget", trimmed.length <= DEFAULT_TRANSCRIPT_BUDGET);
  check("...keeping the opening", trimmed.includes("OPENING MARKER"));
  check("...keeping the close, where the decisions are", trimmed.includes("CLOSING MARKER"));
  check("...dropping the middle", !trimmed.includes("filler line number 2000 "));
  check("...and saying so, rather than truncating silently", /\[\d+ characters of transcript elided\]/.test(trimmed));
  check("the elision reports how much it dropped", (() => {
    const elided = Number(/\[(\d+) characters of transcript elided\]/.exec(trimmed)?.[1]);
    return elided > 0 && elided < rendered.length;
  })());
  check("a transcript inside the budget is untouched", budgetTranscript("short enough") === "short enough");
  check("the budget is configurable", budgetTranscript(rendered, 2000).length <= 2000);
  check("...and still marks the elision at a small budget", budgetTranscript(rendered, 2000).includes("elided"));
  check("a nonsense budget falls back to the default rather than eliding everything", budgetTranscript(rendered, 3).length <= DEFAULT_TRANSCRIPT_BUDGET);
  check("a nonsense budget still leaves a usable transcript", budgetTranscript(rendered, 3).length > 1000);
}
