/** The gateway opens credentials. Only adapter.auth fields go into the run beside the injected grants. */
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { codexFetch, openCodex } from "./codexVault.js";
import { harnessInjection } from "./credential.js";
import { openEnvironmentAntigravity, openEnvironmentClaude, openEnvironmentCodex } from "./environmentSignIns.js";
import { unifiedInbox } from "./unified.js";

// `environmentCredential` opens a healthy sign-in from the run's environment's pool for the harness (SUPA-300); the
// gate calls it only when the bot has none of its own.
const claude = {
  credential: ({ openKey, store, bot }) => openKey(store, bot),
  environmentCredential: ({ openEnvironmentKey = openEnvironmentClaude, store, environment, bot }) => openEnvironmentKey(store, environment, { bot }),
  inject: harnessInjection,
};

const codex = {
  unavailable: "codex unavailable",
  eligible: ({ body }) => body.codex === true,
  credential: ({ openChatGPT = openCodex, env, fetcher, store, bot }) => openChatGPT(store, bot, codexFetch(env, fetcher)).catch(() => null),
  environmentCredential: ({ openEnvironmentChatGPT = openEnvironmentCodex, env, fetcher, store, environment, bot }) => openEnvironmentChatGPT(store, environment, codexFetch(env, fetcher), undefined, { bot }),
  inject: harnessInjection,
};

const antigravity = {
  unavailable: "antigravity unavailable",
  // Check fleet availability before doing any billing or vault work.
  preflight: ({ body, session, env, cloud }) => body.antigravity === true && cloud && unifiedInbox(env, session.workspaceSlug),
  async credential({ openGoogle, store, bot, card, settings }) {
    const profile = await openGoogle(store, bot, card.props.antigravity_account, settings.model).catch(() => null);
    return profile ? { billing: botRunner.ANTIGRAVITY_SIGN_IN, profile } : null;
  },
  environmentCredential: ({ openEnvironmentGoogle = openEnvironmentAntigravity, store, environment, bot, settings }) =>
    openEnvironmentGoogle(store, environment, settings?.model, { bot }),
  inject: () => ({ env: {} }),
  auth: ({ profile }) => ({ profile }),
};

export const harnesses = Object.freeze({ "claude-code": claude, codex, antigravity });

export function harnessOf(id = "claude-code") {
  return typeof id === "string" && Object.hasOwn(harnesses, id) ? harnesses[id] : null;
}
