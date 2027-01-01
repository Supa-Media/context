/** What a form block parses to, and what a filled-in one sends and hears back. `formBlock.ts` draws and submits it. */

/* -------------------------------------------------------------------------- */
/*                         what the grammar hands back                        */
/* -------------------------------------------------------------------------- */

/** One declared field, as `parseFormBlocks` normalizes it. */
export interface FormField {
  readonly name: string;
  readonly ask?: string;
  readonly type: "line" | "text" | "select" | "number" | "date" | "checkbox";
  readonly required: boolean;
  readonly max?: number;
  readonly min?: number;
  readonly options?: readonly string[];
}

/** One parsed block. The shape `forms.js` produces, named for TypeScript. */
export interface FormConfig {
  readonly id: string;
  readonly responses: string;
  readonly layout: "table" | "sections";
  readonly submit: "member" | "editor" | "owner";
  readonly edit_own: boolean;
  readonly show_responses: boolean;
  readonly votes: "named" | "off";
  readonly fields: readonly FormField[];
}

/**
 * A fence in the buffer that will be drawn, and what it parsed to.
 *
 * `from`/`to` span both ```` ``` ```` lines, because that is the range the
 * widget stands in for — the same span `HtmlPreview` uses and for the same
 * reason.
 *
 * `source` is the whole fence verbatim and is what `eq` compares on. Holding
 * the text rather than the parsed config is what lets a widget survive a
 * keystroke elsewhere in the note with the answers somebody has typed still in
 * their boxes: CodeMirror keeps the existing DOM when `eq` says the widget has
 * not changed, and a config object is a fresh identity every parse.
 */
export interface FormFence {
  readonly from: number;
  readonly to: number;
  readonly source: string;
  readonly config: FormConfig | null;
  /** Why it cannot be drawn as a form, or `null`. */
  readonly error: string | null;
  /** The line the fence opens on, 1-based, for the error card. */
  readonly line: number;
}

/* -------------------------------------------------------------------------- */
/*                        the surface that can submit                         */
/* -------------------------------------------------------------------------- */

/** What a filled-in form sends. Field names and answers, nothing else. */
export interface FormSubmission {
  readonly formId: string;
  readonly values: ReadonlyArray<{ field: string; value: string }>;
}

/** What comes back, already phrased for the person who pressed the button. */
export interface FormOutcome {
  readonly ok: boolean;
  readonly message: string;
}

export interface FormResponsesOutcome {
  readonly ok: boolean;
  readonly text?: string;
  readonly message: string;
}

export interface FormVote {
  readonly formId: string;
  readonly responseId: string;
  readonly vote: "up" | "none";
}

export interface FormResponseUpdate {
  readonly formId: string;
  readonly responseId: string;
  readonly values: ReadonlyArray<{ field: string; value: string }>;
}

export interface FormResponseRetract {
  readonly formId: string;
  readonly responseId: string;
}
