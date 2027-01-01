/**
 * What search by meaning needs on a request's store: the model a query is fingerprinted with (`env.AI`, `null` on a
 * host that binds none) and whether the owner's switch is on (`meaningOn`, off `/gateway/binding`). The index itself is
 * the workspace's object's own (`workspaceStore/meaningIndex.js`).
 */
export function attachMeaningSearch(store, { meaningOn = false } = {}, ai) {
  const keep = (name, value) => Object.defineProperty(store, name, { value, enumerable: false, writable: false, configurable: true });
  keep("ai", ai && typeof ai.run === "function" ? ai : null);
  keep("meaningOn", meaningOn === true);
  return store;
}
