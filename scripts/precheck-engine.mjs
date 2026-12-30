/** Only a pure engine diff can omit the mobile typecheck. A rename out of
 * the app includes the old path too, because changedFiles disables renames. */
export function engineLane(changed) {
  const inEngine = (file) => file.startsWith("engine/");
  return {
    run: changed.some((file) => inEngine(file) || file === "apps/mcp/test/workspaceStore.test.mjs"),
    only: changed.length > 0 && changed.every(inEngine),
  };
}
