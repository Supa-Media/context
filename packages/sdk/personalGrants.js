// The authenticated person socket supplies the identity. Never accept a user id.
export const personalGrants = {
  side: "person",
  topic: "grant_list",
  byWorkspace(answer) {
    if (answer?.complete === true && answer.missingWorkspaces === undefined) {
      const grants = personalGrants.read(answer);
      return grants && { grants, missing: new Set() };
    }
    const omitted = answer?.missingWorkspaces;
    if (answer?.complete !== false || !Array.isArray(omitted) || !omitted.length ||
        omitted.length > 200 || !omitted.every(id => typeof id === "string" && id.trim())) return undefined;
    const missing = new Set(omitted);
    const grants = personalGrants.read({ complete: true, grants: answer.grants });
    if (!grants || grants.some(row => missing.has(row.workspaceId))) return undefined;
    return { grants, missing };
  },
  read(answer) {
    if (answer?.complete !== true || answer.missingWorkspaces !== undefined || !Array.isArray(answer.grants) || answer.grants.length > 200) return undefined;
    const ids = new Set();
    const grants = [];
    for (const row of answer.grants) {
      if (row?.isMine !== true || row.status !== "active" || typeof row.isMachine !== "boolean" ||
          ![row.grantId, row.workspaceId, row.clientId].every(id => typeof id === "string" && id.trim()) ||
          ids.has(row.grantId) || !Array.isArray(row.scopes) || !row.scopes.every(s => typeof s === "string") ||
          (row.clientName !== undefined && typeof row.clientName !== "string") ||
          (row.lastUsedAt !== undefined && !Number.isFinite(row.lastUsedAt))) return undefined;
      ids.add(row.grantId);
      const { grantId, workspaceId, clientId, clientName, scopes, status, isMine, isMachine, lastUsedAt } = row;
      grants.push({ grantId, workspaceId, clientId, clientName, scopes, status, isMine, isMachine, lastUsedAt });
    }
    return grants;
  },
};
