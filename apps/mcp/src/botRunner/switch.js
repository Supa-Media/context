import { accounts, profile, updateAccount } from "./agyVault.js";
import { googleAct, validGoogle, isGoogle } from "./antigravity.js";
import shared from "../../../../packages/shared/src/botRunner.cjs";
import { noteProperties } from "../lists/properties.js";
import { setNoteProperty } from "../lists/setProperty.js";
import { loadPrivacyState } from "../privacy/state.js";
import { openNote } from "../tools/notes/noteChange.js";
import { toolWriteNote } from "../tools/notes/write.js";
import { availableModels, connect, connection, disconnect, codexFetch, openCodex, rememberProbe } from "./codexVault.js";
import { harnessInjection, openCredential } from "./credential.js";
import { claudeConnected, disconnectClaude } from "./ownSignIn.js";
import { environmentLoginState, ownSignInPresent } from "./environmentSignIns.js";
import {
  CLAUDE_PLAN_MODELS,
  PROVIDER_BY_HARNESS,
  chooseFor,
  clearSharedProbe,
  environmentOfCard,
  loginsOf,
  movesOldMainToBackup,
  previewTest,
  probeLoginState,
  previousClaudeFor,
  readSharedProbe,
  sameLoginState,
  saveSharedProbe,
  sharedHarnessOn,
  sharedProbeOf,
  sharedRefusalWords,
  sharedStatusOf,
  switchedCardFor,
} from "./sharedHarness.js";
import { readOffer } from "./openRouterCatalog.js";
import { callRunner } from "./runnerClient.js";

const ok = (data) => [data, 200];
const refuse = (message, extra = {}) => [{ error: "refused", message, ...extra }, 409];
const stale = () => refuse("Setup changed. Open the bot again and retest.");
const signIn = (person) => refuse(person ? "Connect ChatGPT in the bot’s Setup and try again." : "Connect ChatGPT using login-start with harness codex, then login-finish with the loginId.");
const fields = {
  models: ["harness"],
  test: ["harness", "model"],
  switch: ["testId", "revision"],
  disconnect: ["harness", "revision"],
  "login-start": ["harness"],
  "login-finish": ["harness", "loginId"],
  "device-check": ["loginId"],
  status: ["loginId", "harness"],
};
export function isSwitchAsk(a) {
  return (
    isGoogle(a) || ["models", "test", "switch", "disconnect", "device-check"].includes(a.op) ||
    a.harness !== undefined ||
    (a.op === "status" && a.loginId !== undefined)
  );
}
export function validSwitchAsk(a) {
  if (isGoogle(a)) return validGoogle(a);
  const keys = fields[a.op];
  if (!Array.isArray(keys) || Object.keys(a).some((k) => !["bot", "op", ...keys].includes(k))) return false;
  if (["switch", "disconnect"].includes(a.op) && (typeof a.revision !== "string" || !a.revision || a.revision.length > 512)) return false;
  if (a.op === "switch") return typeof a.testId === "string" && /^[a-f0-9-]{36}$/.test(a.testId);
  if (a.op === "login-finish") return a.harness === "codex" && typeof a.loginId === "string" && /^[a-f0-9]{32}$/.test(a.loginId);
  if (a.op === "device-check" || (a.op === "status" && a.loginId !== undefined))
    return typeof a.loginId === "string" && /^[a-f0-9-]{8,64}$/.test(a.loginId);
  if (a.op === "disconnect" || (a.op === "status" && a.harness !== undefined && a.loginId === undefined)) return ["codex", "claude-code"].includes(a.harness);
  if (a.op === "test") return shared.CLOUD_HARNESSES.includes(a.harness) && typeof a.model === "string" && (!!shared.modelOf(a.model) || (a.harness === "claude-code" && shared.isOpenRouterId(a.model)));
  if (a.op === "models") return a.harness === "codex" || a.harness === "claude-code";
  return a.harness === "codex";
}

// Edit only runner settings. Retain the previous Claude billing and model, including DeepSeek.
export function switchedCard(text, target) {
  const p = noteProperties(text);
  const current = shared.runSettings(p);
  const changes = { harness: target.harness, model: target.model, billing: target.billing };
  if (target.harness === "codex" && current.harness === "claude-code") {
    changes.claude_model = current.model;
    changes.claude_billing = current.billing;
  }
  for (const [name, value] of Object.entries(changes)) {
    const next = setNoteProperty(text, name, value);
    if (next.error) return null;
    text = next.text;
  }
  return text;
}

export async function switchAct(ask, store, session, env, card, person) {
  if (isGoogle(ask)) return googleAct(ask,store,session,env,card,person);
  const { bot, op, harness, model } = ask;
  const { userId: owner, workspaceId } = store.actor;
  const where = { workspaceId, bot };
  // A computer's bot runs on that computer's own sign-in: there is no sign-in of Context's to switch or test.
  if (card?.mine && shared.runsOnComputer(card.props)) return refuse("This bot runs on a computer, on that computer's own sign-in. Change its harness on its card.");
  if (!owner || !card?.mine || !shared.runsOnCloudflare(card.props)) return refuse("Choose one of your Context-managed bots.");
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return stale();
  const args = [store, session.scope, privacy.rules, privacy.overrides];
  const note = await openNote(...args, card.path);
  if (!note.etag || !note.body) return stale();
  const revision = note.etag;
  const p = noteProperties(note.body);
  const flagOn = sharedHarnessOn(session);
  if (!shared.runsOnCloudflare(p) || ["belongs_to", "mail_name", "harness", "model", "billing"].some((k) => p[k] !== card.props[k]))
    return stale();
  if (op === "status" && harness === "claude-code" && !flagOn) {
    return ok({ connected: await claudeConnected(store, bot), revision });
  }
  if (op === "disconnect" && harness === "claude-code") {
    if (revision !== ask.revision) return stale();
    const removed = await disconnectClaude(store, env, { bot, props: p });
    return removed.error ? refuse(removed.error) : ok(removed);
  }
  const current = shared.runSettings(p);
  const entry = await connection(store, bot);
  // A bot switched straight from Claude has no ChatGPT vault entry.
  const prior = current.harness==="antigravity" && !entry ?
    (await accounts(store,bot)).find(e=>e.meta.antigravity.ref===p.antigravity_account) : null;
  const connected = !!entry && !entry.meta.codex.off;
  const previous = flagOn
    ? previousClaudeFor(p)
    : current.harness !== "claude-code" ? p.claude_model : current.model;
  const billing = current.harness !== "claude-code" ? p.claude_billing : current.billing;
  if (op === "status") {
    const status = await callRunner(env, "/status", where);
    const ownClaude = harness === "claude-code";
    const connectedHere = ownClaude ? await claudeConnected(store, bot) : connected;
    let extra = {};
    if (flagOn && current.billing === shared.CLAUDE_SIGN_IN) {
      try {
        const environment = await environmentOfCard({ props: p, path: card.path, store, session, env });
        const logins = await loginsOf({ store, bot, environment });
        extra = sharedStatusOf({ props: p, environment, logins });
      } catch {
        return refuse("Couldn’t check logins. Try again.");
      }
    }
    return ok({
      connected: connectedHere,
      revision,
      previous,
      current,
      active: status?.active ?? null,
      state: connectedHere ? "connected" : "disconnected",
      lastError: status?.lastError ?? null,
      ...extra,
    });
  }
  if (op === "login-start") {
    // The owner-only MCP and console paths share the isolated login box. Only the
    // short-lived user code may leave here, never a polling secret or OAuth token.
    const started = await callRunner(env, "/codex/start", { ...where, owner }, { timeoutMs: 65000 });
    if (started?.status !== 200 || typeof started.code !== "string" || !/^[A-Z0-9]{4,6}-[A-Z0-9]{4,6}$/.test(started.code) ||
        typeof started.loginId !== "string" || !/^[a-f0-9]{32}$/.test(started.loginId))
      return refuse("ChatGPT sign-in didn’t start. Try again.");
    return ok({
      code: started.code, loginId: started.loginId, url: "https://auth.openai.com/codex/device",
      ...(Number.isFinite(started.expires) ? { expires: started.expires } : {}),
      ...(!person ? { next: "Show the owner the OpenAI URL and one-time code privately. They enter it on OpenAI. After approval call login-finish with this bot, harness codex and loginId only. Never ask for a password or token." } : {}),
    });
  }
  if (op === "device-check" || op === "login-finish") {
    if (op === "device-check" && !person) return refuse("Use login-finish with harness codex.");
    const result = await callRunner(env, "/codex/check", { ...where, owner, loginId: ask.loginId });
    if (result?.status !== 200) return refuse("Couldn’t check sign-in. Try again with the same loginId.");
    if (result.state === "pending") return ok({ state: "pending", ...(!person ? { next: "Wait for approval and repeat login-finish with the same loginId." } : {}) });
    if (result?.state !== "connected" || !(await connect(store, bot, result)))
      return refuse("Sign-in ended. Enable device login in ChatGPT and try again.");
    if (current.harness === "codex") await callRunner(env,"/next-run",where);
    return ok({ state: "connected", ...(!person ? { next: "List models with harness codex. Test the chosen model, then switch with testId and revision." } : {}) });
  }
  if (op === "disconnect") {
    if (revision !== ask.revision || !connected || !(await disconnect(store, entry))) return stale();
    if (current.harness === "codex") await callRunner(env,"/next-run",where);
    return ok({ ok: true });
  }
  if (op === "switch") {
    const sharedProbe = flagOn ? await readSharedProbe(store, bot).catch(() => null) : null;
    if (flagOn && sharedProbe !== null && !sharedProbe.own && sharedProbe.testId === ask.testId) {
      const changed = () => refuse("This bot’s setup changed. Check the current provider, then test again.");
      if (sharedProbe.revision !== revision || ask.revision !== revision || sharedProbe.path !== card.path) return changed();
      if (!Number.isFinite(sharedProbe.until) || sharedProbe.until <= Date.now()) {
        await clearSharedProbe(store, bot, sharedProbe.testId);
        return refuse("This test is no longer valid. Test again. Your bot is unchanged.");
      }
      let environment;
      try { environment = await environmentOfCard({ props: p, path: card.path, store, session, env }); } catch { return refuse("Couldn’t check logins. Try again."); }
      if (environment === null) {
        await clearSharedProbe(store, bot, sharedProbe.testId);
        return refuse("The login you tested was removed or reconnected. Test again.");
      }
      const state = await probeLoginState(store, environment, sharedProbe);
      if (state === null) {
        await clearSharedProbe(store, bot, sharedProbe.testId);
        return refuse("The login you tested was removed or reconnected. Test again.");
      }
      const provider = PROVIDER_BY_HARNESS[sharedProbe.harness];
      const selected = await chooseFor({ store, session, env, card, props: p, bot, provider, model: sharedProbe.model, environment, pinned: `${sharedProbe.harness}/${sharedProbe.account}` });
      if (selected.refused || selected.signIn !== "environment") {
        await clearSharedProbe(store, bot, sharedProbe.testId);
        return refuse("The login you tested was removed or reconnected. Test again.");
      }
      const opened = await environmentLoginState(environment.environmentStore, environment.name, sharedProbe.harness, sharedProbe.account).catch(() => null);
      if (!sameLoginState(sharedProbe, opened)) {
        await clearSharedProbe(store, bot, sharedProbe.testId);
        return refuse("The login you tested was removed or reconnected. Test again.");
      }
      let logins = null;
      try { logins = await loginsOf({ store, bot, environment }); } catch { return refuse("Couldn’t check logins. Try again."); }
      const sharedOnly = !Object.values(logins.own).some(Boolean);
      const content = switchedCardFor({
        text: note.body,
        target: { harness: sharedProbe.harness, model: sharedProbe.model, billing: sharedProbe.billing, shared: false },
        moves: movesOldMainToBackup(p, sharedOnly),
      });
      if (content === null) return changed();
      const written = await toolWriteNote(...args, { path: card.path, content, expected_etag: revision });
      if (written.isError) return changed();
      await clearSharedProbe(store, bot, sharedProbe.testId).catch(() => null);
      const handoff = await callRunner(env, "/next-run", where);
      return ok({ ok: true, current: shared.runSettings(noteProperties(content)),
        ...(handoff?.ok ? {} : { warning: "Saved. The runner couldn’t confirm the handoff. Check its activity." }) });
    }
    const probe = sharedProbe?.own && sharedProbe.testId === ask.testId ? sharedProbe : entry?.meta.probe ?? prior?.meta.antigravity.claudeProbe;
    if (flagOn) {
      if (!probe || probe.testId !== ask.testId)
        return refuse("This test is no longer valid. Test again. Your bot is unchanged.");
      if (probe.revision !== revision || ask.revision !== revision || probe.path !== card.path)
        return refuse("This bot’s setup changed. Check the current provider, then test again.");
      if (!Number.isFinite(probe.until) || probe.until <= Date.now())
        return refuse("This test is no longer valid. Test again. Your bot is unchanged.");
      if (probe.harness === "claude-code") {
        const key = await openCredential(store, bot);
        if (!key || key.billing !== probe.billing || (await fingerprint(key.token)) !== probe.key)
          return refuse("The login you tested was removed or reconnected. Test again.");
      } else if (!connected) return refuse("The login you tested was removed or reconnected. Test again.");
    } else {
      if (
        !probe ||
        probe.testId !== ask.testId ||
        probe.revision !== revision ||
        ask.revision !== revision ||
        probe.path !== card.path ||
        probe.until <= Date.now()
      )
        return stale();
      if (probe.harness === "claude-code") {
        const key = await openCredential(store, bot);
        if (!key || key.billing !== probe.billing || (await fingerprint(key.token)) !== probe.key) return stale();
      } else if (!connected) return stale();
    }
    let content;
    if (flagOn) {
      let sharedOnly = false;
      try {
        const environment = await environmentOfCard({ props: p, path: card.path, store, session, env });
        const logins = await loginsOf({ store, bot, environment });
        sharedOnly = !Object.values(logins.own).some(Boolean);
      } catch {
        // The own-sign-in probe only needs this for the backup preview; fall back to today's line-preserving behavior.
        sharedOnly = false;
      }
      content = switchedCardFor({
        text: note.body,
        target: { harness: probe.harness, model: probe.model, billing: probe.billing, shared: false },
        moves: movesOldMainToBackup(p, sharedOnly),
      });
      if (!content) return refuse("This bot’s setup changed. Check the current provider, then test again.");
    } else content = switchedCard(note.body, probe);
    if (!content) return stale();
    const written = await toolWriteNote(...args, { path: card.path, content, expected_etag: revision });
    if (written.isError) return flagOn ? refuse("This bot’s setup changed. Check the current provider, then test again.") : stale();
    if (probe.own) await clearSharedProbe(store, bot, probe.testId).catch(() => null);
    const handoff = await callRunner(env,"/next-run",where);
    return ok({ ok: true, current: shared.runSettings(noteProperties(content)),
      ...(handoff?.ok ? {} : {warning:"Saved. The runner couldn’t confirm the handoff. Check its activity."}) });
  }
  if (flagOn && (op === "models" || op === "test") && current.billing === shared.CLAUDE_SIGN_IN && ["codex", "claude-code"].includes(harness)) {
    const ownTarget = await ownSignInPresent(store, bot, harness).catch(() => true);
    if (!ownTarget) {
      let environment = null;
      let logins = null;
      try {
        environment = await environmentOfCard({ props: p, path: card.path, store, session, env });
        logins = await loginsOf({ store, bot, environment });
      } catch {
        return refuse("Couldn’t check logins. Try again.");
      }
      if ((logins.shared?.[harness] ?? []).length > 0) {
        const provider = PROVIDER_BY_HARNESS[harness];
        const selected = await chooseFor({ store, session, env, card, props: p, bot, provider, model: op === "test" ? model : undefined, environment });
        if (selected.refused || selected.signIn !== "environment") {
          const words = sharedRefusalWords({ provider, logins, person, operation: op });
          return refuse(words.message, words.retryAt !== undefined ? { retryAt: words.retryAt } : {});
        }
        if (op === "models") {
          if (harness === "claude-code") return ok({ models: [...CLAUDE_PLAN_MODELS] });
          if (harness !== "codex") return refuse("Choose a model available on this Claude plan.");
          let diagnostic;
          const report = (message) => { diagnostic = message; };
          const models = await availableModels(selected.credential, codexFetch(env), report);
          if (diagnostic) return refuse(diagnostic);
          if (!models.length) return refuse("No supported models were available. Reconnect ChatGPT or check your plan.");
          return ok({ models });
        }
        const login = environment === null ? null : await environmentLoginState(environment.environmentStore, environment.name, harness, selected.credential.account).catch(() => null);
        if (login === null) return refuse("The login you tested was removed or reconnected. Test again.");
        if (harness === "codex") {
          let diagnostic;
          const report = (message) => { diagnostic = message; };
          const models = await availableModels(selected.credential, codexFetch(env), report);
          if (diagnostic) return refuse(diagnostic);
          if (!models.length) return refuse("No supported models were available. Reconnect ChatGPT or check your plan.");
          if (!models.includes(model)) return refuse("Choose a model available on this ChatGPT plan.");
        } else if (shared.modelOf(model)?.provider !== "anthropic") {
          return refuse("Choose a model available on this Claude plan.");
        }
        const result = await callRunner(env, "/probe", { ...where, model, harness, ...harnessInjection({ ...selected.credential }, model) }, { timeoutMs: 80000 });
        if (!result?.ok) return refuse("The test failed. Check access and usage limits. Your bot is unchanged.");
        const afterLogin = environment === null ? null : await environmentLoginState(environment.environmentStore, environment.name, harness, selected.credential.account).catch(() => null);
        if (!sameLoginState(login, afterLogin)) return refuse("The login you tested was removed or reconnected. Test again.");
        const testId = crypto.randomUUID();
        const probe = sharedProbeOf({ testId, revision, path: card.path, harness, model, environment, login, until: Date.now() + 300000 });
        if (await saveSharedProbe(store, bot, probe) === null) return stale();
        const sharedOnly = !Object.values(logins.own).some(Boolean);
        const meta = await previewTest({
          text: note.body, props: p, target: { harness, model, billing: selected.credential.billing ?? shared.CLAUDE_SIGN_IN, shared: false },
          sharedOnly, store, bot, environment, logins, env, session,
        });
        return ok({ testId, revision, harness, model, ...meta });
      }
    }
  }
  const codex = harness === "codex";
  let diagnostic;
  const report = (message) => { diagnostic = message; };
  const auth = codex ? await openCodex(store, bot, codexFetch(env), report) : await openCredential(store, bot);
  if (diagnostic) return refuse(diagnostic);
  if (codex && connected && !auth) return refuse("Couldn’t open the saved ChatGPT connection. Check its status and retry.");
  if (codex && !auth) return signIn(person);
  if (!codex && (!auth || model !== previous || auth.billing !== billing))
    return refuse("Reconnect the previous Claude Code account first.");
  if (codex) {
    const models = await availableModels(auth, codexFetch(env), report);
    if (diagnostic) return refuse(diagnostic);
    if (!models.length) return refuse("No supported models were available. Reconnect ChatGPT or check your plan.");
    if (op === "models") return ok({ models });
    if (!models.includes(model)) return refuse("Choose a model available on this ChatGPT plan.");
  }
  // A bot that went to a shared login from its own Claude has no sign-in of its own to keep this test beside.
  const alone = flagOn && !codex && !entry && !prior;
  if ((!entry && !prior && !alone) || (codex && auth.version !== entry?.meta.codex.version)) return stale();
  // The companies an OpenRouter key's test may use, chosen as a run's are.
  const offer = !codex && billing === "openrouter-key" ? await readOffer(model).catch(() => undefined) : undefined;
  if (offer === null) return refuse("OpenRouter doesn’t offer this bot’s model now. Pick another on its card.");
  if (offer === undefined && !codex && billing === "openrouter-key") return refuse("OpenRouter couldn’t be reached. Try again.");
  const result = await callRunner(env, "/probe", { ...where, model, harness, ...harnessInjection({ ...auth, offer }, model) }, { timeoutMs: 80000 });
  if (!result?.ok) return refuse("The test failed. Check access and usage limits. Your bot is unchanged.");
  const testId = crypto.randomUUID();
  const probe = {
    testId,
    revision,
    harness,
    model,
    path: card.path,
    billing: auth.billing,
    until: Date.now() + 300000,
    key: codex ? null : await fingerprint(auth.token),
  };
  const okTest = async () => {
    if (!flagOn) return ok({ testId, revision, harness, model });
    let environment = null;
    let logins = null;
    try {
      environment = await environmentOfCard({ props: p, path: card.path, store, session, env });
      logins = await loginsOf({ store, bot, environment });
    } catch {
      // The test passed and is saved; leave the preview out rather than guess the backups.
      return ok({ testId, revision, harness, model, tries: null });
    }
    const sharedOnly = !Object.values(logins.own).some(Boolean);
    const meta = await previewTest({ text: note.body, props: p, target: { harness, model, billing: auth.billing, shared: false }, sharedOnly, store, bot, environment, logins, env, session });
    return ok({ testId, revision, harness, model, ...meta });
  };
  if (alone) return (await saveSharedProbe(store, bot, { ...probe, own: true })) === null ? stale() : okTest();
  if (prior && !codex) {
    const saved=await profile(store,prior);
    return saved && await updateAccount(store,prior,saved,{claudeProbe:probe}) ? okTest() : stale();
  }
  return (await rememberProbe(store, entry, probe)) ? okTest() : stale();
}

async function fingerprint(value) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))).join(".");
}
