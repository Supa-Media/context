/**
 * Absent-only creates for the communications writers (SUPA-484, point 1).
 *
 * A note made outside the note-write route (a calendar day, a Gmail or Chat day
 * part, a contact page, a form's answers sheet) must be created only when the
 * name is still free, so a note that landed between the read and the write is
 * never written over. Where the store cannot guarantee that (`capabilities.conditionalCreate`
 * is not true), there is no unconditional fallback: nothing is written, and the
 * refusal is visible so the next pass can retry it.
 */

/** The code and message marker a refusal carries, so catches and logs can name it without a path. */
export const NO_CONDITIONAL_CREATE = "refused:no_conditional_create";

/** Whether `store` declares that it can create only when the name is absent. */
export function canCreateAbsentOnly(store) {
  return store?.capabilities?.conditionalCreate === true;
}

/** The error a caller raises instead of an unconditional create. Never names a path. */
export function noConditionalCreate(what) {
  const error = new Error(`${what}: ${NO_CONDITIONAL_CREATE}: this store cannot create absent-only, so nothing was written; try again on storage that can`);
  error.name = "NoConditionalCreate";
  error.code = "no_conditional_create";
  return error;
}
