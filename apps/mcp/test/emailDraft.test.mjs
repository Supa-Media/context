/**
 * A DRAFT IN THE PERSON'S GMAIL, END TO END: `save_email_draft` saves one
 * email in their own Drafts and sends nothing, so unlike `send_email` it runs
 * at once with no yes (`src/tools/email.js`). The control plane still picks
 * the Gmail that may keep it and holds the draft limits
 * (`apps/convex/__tests__/personEmailDraft.test.ts`).
 *
 * Driven through the MCP door only. A texted draft (Tex's turn) is checked on Tex's side.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named check observed failing, reverted.
 *
 *  1. `store.email.draft` pointed at `sendPersonEmail` in `http/routing.js`.
 *     → `an MCP client saves a draft the same way` fails.
 *  2. `save_email_draft` added to `HELD_GATES`. → the same check fails: the
 *     draft waits for a yes.
 */

import { call, textOf, createEgressWorld, TOKEN_MCP } from "./agentEgressFixtures.mjs";

const EMAIL = { to: ["jo@example.com"], subject: "Thursday", body: "Hi Jo,\n\nThursday at 3 works for me." };

export async function runEmailDraftChecks(check) {
  const world = await createEgressWorld();
  const { env, controlPlane } = world;
  const drafts = () => controlPlane.emailCalls.filter((entry) => entry.draft === true);
  const sends = () => controlPlane.emailCalls.filter((entry) => entry.draft !== true);

  try {
    controlPlane.flags.emailSender = "ada@gmail.example";
    controlPlane.flags.emailDrafter = "ada@gmail.example";

    const viaClient = await call(env, TOKEN_MCP, "save_email_draft", EMAIL);
    check(
      "an MCP client saves a draft at once, and nothing is sent",
      viaClient.isError !== true && /Nothing was sent/.test(textOf(viaClient)) && drafts().length === 1 && sends().length === 0 &&
        JSON.stringify(drafts()[0].email) === JSON.stringify({ to: EMAIL.to, cc: [], subject: EMAIL.subject, body: EMAIL.body }),
    );

    const invalid = await call(env, TOKEN_MCP, "save_email_draft", { ...EMAIL, to: ["Jo <jo@example.com>"] });
    check(
      "a draft that is not one plain email is refused before the control plane hears of it",
      invalid.isError === true && /^Not saved: to has something/.test(textOf(invalid)) && drafts().length === 1,
    );

    controlPlane.flags.emailDrafter = null;
    const none = await call(env, TOKEN_MCP, "save_email_draft", EMAIL);
    check(
      "with no Gmail that may keep drafts, it sends the one-reconnect link and never hands the draft back",
      none.isError === true && /one reconnect lets you save it/.test(textOf(none)) && !/to copy instead/.test(textOf(none)),
    );
  } finally {
    world.restore();
  }
}
