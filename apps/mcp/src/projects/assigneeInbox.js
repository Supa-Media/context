/**
 * Which names no mail reaches, for the Projects app's rule on who work may go to (`packages/projects/rules/inbox.js`,
 * bound in `saveHooks.js`). The workspace object knows the bot cards and the people's delegates (`lifecycleAsks.js`
 * `unreached`). A person typing in the app is not stopped mid-word.
 */

/** Which of `names` reach no inbox here, or null where that can't be told. */
export async function unreachedNames(store, names) {
  if (typeof store?.objectBots?.lifecycleUnreached !== "function") return null;
  const lost = await store.objectBots.lifecycleUnreached(names);
  return Array.isArray(lost) ? lost : null;
}

/** Whether `name` reaches no inbox here. False where that can't be told. */
export const hasNoInbox = async (store, name) => ((await unreachedNames(store, [name])) ?? []).length > 0;
