/**
 * Whether the person's own mailboxes are working
 * (`docs/decisions/communications/mail-health.md`). The token is forwarded
 * verbatim; the control plane clears the owner of their personal workspace
 * from it and answers nothing to anyone else. No mail crosses.
 */

const STATES = new Set(["ok", "needs_reconnect", "store_full", "stale", "recovering"]);

/** A read that should never hold `orient` or a check-in up for long. */
const MAIL_HEALTH_TIMEOUT_MS = 3_000;

const PRODUCTS = new Set(["gmail", "calendar", "chat"]);
const productList = (value) => (Array.isArray(value) ? value.filter((product) => PRODUCTS.has(product)) : []);

/** The products part of a mailbox, known names only, or null when the control plane sent none. */
function productsOf(value) {
  if (value === null || typeof value !== "object") return null;
  const lastReconnectLeftOut = Array.isArray(value.lastReconnectLeftOut)
    ? value.lastReconnectLeftOut.filter((one) => PRODUCTS.has(one?.product)).map((one) => ({ product: one.product, reads: one.reads === true }))
    : [];
  return {
    products: {
      works: productList(value.works),
      leftOut: productList(value.leftOut),
      needsAiAccess: productList(value.needsAiAccess),
      lastReconnectLeftOut,
    },
  };
}

export function createMailHealthMethods({ post }) {
  return {
    /**
     * `[{ address, state, lastSyncedAt, tell, readOnly, sendsAs, products }]` for the owner of this personal
     * workspace, or null for anyone else. A mailbox in a state this gateway
     * does not know is left out.
     */
    async readMailHealth(accessToken, workspaceId) {
      const parsed = await post(
        "/gateway/mail-health",
        { accessToken, expectedWorkspaceId: workspaceId },
        { timeoutMs: MAIL_HEALTH_TIMEOUT_MS },
      );
      if (!Array.isArray(parsed?.mailboxes)) return null;
      return parsed.mailboxes
        .filter((mailbox) => typeof mailbox?.address === "string" && STATES.has(mailbox.state))
        .map((mailbox) => ({
          address: mailbox.address,
          state: mailbox.state,
          lastSyncedAt: typeof mailbox.lastSyncedAt === "number" ? mailbox.lastSyncedAt : null,
          tell: mailbox.tell === true,
          readOnly: mailbox.readOnly === true,
          // Its "Send mail as" addresses, which send_email may name as from (`apps/convex/functions/lib/gmailSendAs.ts`).
          sendsAs: Array.isArray(mailbox.sendsAs) ? mailbox.sendsAs.filter((address) => typeof address === "string" && address.length <= 254).slice(0, 30) : [],
          // What works on the account behind it, product by product: data for Tex, absent from an older control plane.
          ...(productsOf(mailbox.products) ?? {}),
        }));
    },

    /**
     * The person's own onboarding state for their Tex's Nudge (`apps/convex/functions/texOnboarding.ts`
     * `stateForOwner`): `{ rung, has, aiApp }`, their life rung (a to d, or null), the catalog marks they have, by code,
     * and whether an AI app of theirs is connected. `aiApp` is null for anything but a yes or no: it couldn't be told.
     * The same owner rule as their mailboxes; null for anyone else or a control plane that answers nothing.
     */
    async readOnboardingState(accessToken, workspaceId) {
      const parsed = await post("/gateway/tex-onboarding-state", { accessToken, expectedWorkspaceId: workspaceId }, { timeoutMs: MAIL_HEALTH_TIMEOUT_MS });
      const state = parsed?.state;
      if (state === null || typeof state !== "object") return null;
      const rung = ["a", "b", "c", "d"].includes(state.rung) ? state.rung : null;
      const has = state.has !== null && typeof state.has === "object" ? Object.fromEntries(Object.entries(state.has).filter(([name, value]) => /^[a-z_]{1,32}$/.test(name) && typeof value === "boolean").slice(0, 20)) : {};
      return { rung, has, aiApp: typeof state.aiApp === "boolean" ? state.aiApp : null };
    },

    /** Tex's check-in is about to text these states. Answers how many the control plane kept. */
    async raiseMailNotices(accessToken, workspaceId, mailboxes) {
      const parsed = await post("/gateway/mail-health/raised", {
        accessToken,
        expectedWorkspaceId: workspaceId,
        mailboxes: mailboxes.map(({ address, state }) => ({ address, state })),
      });
      return typeof parsed?.raised === "number" ? parsed.raised : 0;
    },
  };
}
