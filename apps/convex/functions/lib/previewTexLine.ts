import { texNumberHere, type TexLineEnv } from "./adminFns/texAllowlist";
import { isIsolatedPreview } from "./previewDeployment";
import { isFictionalPhone } from "./testAccounts";

/**
 * A pull request's preview as a place to test the web "Text Tex" handoff end to end, with no person and no phone
 * (Steve Jobs, 2026-12-09, t_o63n). Two things a preview lacked:
 *
 *  - a Tex number. Previews never hold a texting line (`packages/sandbox/src/guards.mjs` bars `TEX_LINE_NUMBERS`),
 *    so `texNumberHere` is null there and the handoff is skipped. A preview answers with a fictional 555-01XX
 *    number of its own instead, which the preview's texts simulator stands in for. It is that number on every
 *    preview, whatever the preview's variables say, so a real line copied onto a preview is never shown there.
 *  - a sign-in code for a never-seen fictional number. A preview has no SMS sender, and Tex's line texts codes only
 *    to numbers that already text it. On a preview, a code for a fictional number is held instead of sent, and the
 *    preview's CI reissues it with the preview deploy key (`phoneCodes:previewReissue`), as it does for the "Check
 *    it's you" code (`emailProof:previewReissue`).
 *
 * Both ask `isIsolatedPreview` and nothing else, so production and staging are untouched: there `texNumberFor` is
 * `texNumberHere` and no code is ever held. `__tests__/previewTexLine.test.ts` holds both ways.
 */

/** The preview's stand-in Tex number: fictional (555-01XX), so no real person or line holds it. */
export const PREVIEW_TEX_NUMBER = "+15555550100";

type Environment = TexLineEnv & Record<string, string | undefined>;

/** Tex's number on this deployment: the preview's stand-in on a preview, else the deployment's own setting. */
export function texNumberFor(env: Environment = process.env): string | null {
  if (isIsolatedPreview(env)) return PREVIEW_TEX_NUMBER;
  return texNumberHere({ TEX_NUMBER: env.TEX_NUMBER, TEX_LINE_NUMBERS: env.TEX_LINE_NUMBERS });
}

/** Whether a sign-in code for `phone` is held for the preview's CI instead of sent: a fictional number, on a preview. */
export function holdsPreviewCode(phone: string, env: Environment = process.env): boolean {
  return isIsolatedPreview(env) && isFictionalPhone(phone);
}
