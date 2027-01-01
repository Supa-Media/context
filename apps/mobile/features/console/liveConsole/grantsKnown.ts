/** An empty grant list is an answer. A pending or failed query leaves the count incomplete. */
export function grantsKnown(
  workspaceIds: readonly string[] | undefined,
  lists: ReadonlyMap<string, unknown>,
  results: Readonly<Record<string, unknown>>,
): boolean {
  return workspaceIds !== undefined && workspaceIds.every(
    (id) => Array.isArray(lists.get(id)) || Array.isArray(results[`grants:${id}`]),
  );
}
