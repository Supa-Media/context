import type { NotePage, NoteQueryInput, NoteRow, OfferQueryInput } from "./data.js";

export function answerLocally(rows: readonly NoteRow[], input: NoteQueryInput | OfferQueryInput): NotePage | null;
