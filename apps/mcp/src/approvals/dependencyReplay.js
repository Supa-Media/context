/** Offline-only dependency gate for a single project step. Receipts are assumed verified by the caller. */
export function replayStep({ workspace, project, step, revision, owner, dependencies, receipts, dispatched }) {
  for (const [name, value] of Object.entries({ workspace, project, step, revision, owner })) {
    if (typeof value !== "string" || value.trim().length === 0)
      throw new TypeError(`${name} must be a nonempty string`);
  }
  if (!Array.isArray(dependencies) || !Array.isArray(receipts) || !Array.isArray(dispatched))
    throw new TypeError("dependencies, receipts, and dispatched must be arrays");
  const ids = new Set();
  for (const dependency of dependencies) {
    if (
      !dependency ||
      typeof dependency.id !== "string" ||
      !dependency.id.trim() ||
      typeof dependency.actor !== "string" ||
      !dependency.actor.trim()
    )
      throw new TypeError("malformed dependency");
    if (ids.has(dependency.id)) throw new TypeError("duplicate dependency id");
    ids.add(dependency.id);
  }
  const key = JSON.stringify([workspace, project, step, revision]);
  const waiting = dependencies.filter(
    (dependency) =>
      !receipts.some(
        (receipt) =>
          receipt &&
          receipt.workspace === workspace &&
          receipt.project === project &&
          receipt.step === step &&
          receipt.revision === revision &&
          receipt.id === dependency.id &&
          receipt.actor === dependency.actor,
      ),
  );
  return {
    waiting,
    resume: waiting.length === 0 && dependencies.length > 0 && !dispatched.includes(key) ? { owner, key } : null,
  };
}
