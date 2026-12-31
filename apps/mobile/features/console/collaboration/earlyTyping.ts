/**
 * Feature flag for SUPA-392: a note opened from a link takes typing at once
 * while its shared document connects, keeping the early letters as a draft
 * until they are merged. Off by default (`packages/shared/src/texShared/flags.cjs`).
 */
export const KEEP_EARLY_TYPING_FLAG = "notes.keep-early-typing";
