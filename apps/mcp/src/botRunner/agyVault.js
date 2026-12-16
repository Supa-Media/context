// Each sign-in gets a separate opaque reference so reconnect is reversible.
// The CLI owns the encrypted profile. Never expose the profile through setup.
import {
  changeEntry,
  listMeta,
  newEntryId,
  readSecret,
  writeEntry,
} from "../vault/entries.js";
const scope = (store) => [store, store.encryptionKey, store.actor.workspaceId];
const uuid = () => crypto.randomUUID();
export async function accounts(store, bot) {
  const owner = store.actor.userId;
  if (!owner) return [];
  return (await listMeta(...scope(store)))
    .filter(
      ({ meta }) =>
        meta.createdBy === owner &&
        meta.madeBy === "bot-runner" &&
        meta.antigravity?.bot === bot &&
        !meta.antigravity.off,
    )
    .sort((a, b) => b.meta.updatedAt - a.meta.updatedAt);
}
export async function saveAccount(store, bot, key, result, loginId) {
  const user = store.actor.userId;
  if (!user || !result.data || !key || !result.models?.length) return null;
  const ref = uuid(),
    version = uuid(),
    now = Date.now();
  const meta = {
    type: "secret",
    name: bot + " Antigravity",
    sites: [],
    fields: [],
    people: [user],
    createdBy: user,
    createdAt: now,
    updatedAt: now,
    madeBy: "bot-runner",
    antigravity: {
      bot,
      ref,
      version,
      loginId,
      models: result.models,
      quota: result.quota,
    },
  };
  const secret = {
    fields: [],
    antigravity: { key, data: result.data, version },
  };
  await writeEntry(...scope(store), { id: newEntryId(), meta, secret });
  return ref;
}
export async function profile(store, entry) {
  if (
    !entry ||
    entry.meta.createdBy !== store.actor.userId ||
    entry.meta.antigravity.off
  )
    return null;
  const auth = (await readSecret(...scope(store), entry.id))?.antigravity;
  if (
    !auth?.key ||
    !auth.data ||
    auth.version !== entry.meta.antigravity.version
  )
    return null;
  return { key: auth.key, data: auth.data };
}
export async function updateAccount(store, entry, auth, patch) {
  const prior = entry.meta.antigravity;
  return !!(
    await changeEntry(...scope(store), entry.id, (meta) => {
      if (
        meta.createdBy !== store.actor.userId ||
        meta.antigravity?.version !== prior.version ||
        prior.off
      )
        return null;
      const version = uuid();
      const antigravity = auth
        ? { ...prior, probe: null, claudeProbe:null, ...patch, version }
        : { ref: prior.ref, bot: prior.bot, off: true, version };
      return {
        meta: { ...meta, updatedAt: Date.now(), antigravity },
        secret: auth
          ? { fields: [], antigravity: { ...auth, version } }
          : { fields: [] },
      };
    })
  ).written;
}
export async function openAntigravity(store, bot, ref, model) {
  const entry = (await accounts(store, bot)).find(
    (e) => e.meta.antigravity.ref === ref,
  );
  if (!entry?.meta.antigravity.models.some((row) => row.id === model))
    return null;
  return profile(store, entry);
}
