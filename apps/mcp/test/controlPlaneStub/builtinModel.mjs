/**
 * The control plane's gate and meter for the built-in model, for the stub: `/gateway/builtin-model` and its `/usage`,
 * reduced to what a test sets (a verdict per workspace) and what it got (starts, rounds and reports), kept as
 * `apps/convex/functions/builtinModel.ts` keeps them. Each run is counted once, by its token: a round whose
 * start was counted is allowed with no second count, and a round with no counted start is counted then.
 */

export function createBuiltinRoutes(grantForAccessToken, ok) {
  const verdicts = new Map();
  const reports = [];
  const starts = [];
  // Model rounds' own asks (`texModel.js` `roundGate`), and the tokens whose run is counted (`builtinCountedRuns`).
  const rounds = [];
  const counted = new Set();

  async function handle(path, body) {
    const grant = await grantForAccessToken(body.accessToken);
    const known = grant && (body.expectedWorkspaceId ?? grant.workspaceId) === grant.workspaceId;
    if (path === "/gateway/builtin-model/usage") {
      if (known) reports.push({ workspaceId: grant.workspaceId, ...body, accessToken: undefined });
      return ok({ recorded: Boolean(known) });
    }
    if (!known) return ok({ verdict: null });
    if (body.round === true) {
      // A round with no counted start is counted now: on a test's verdict for the workspace, or allowed (Tex is free, under the cap).
      const was = counted.has(body.accessToken);
      rounds.push({ workspaceId: grant.workspaceId, counted: was, ...(body.background === true ? { background: true } : {}) });
      if (was) return ok({ verdict: { allowed: true, remaining: 0 } });
      const verdict = verdicts.get(grant.workspaceId) ?? { allowed: true, remaining: 1 };
      if (verdict?.allowed === true) counted.add(body.accessToken);
      return ok({ verdict });
    }
    starts.push({ workspaceId: grant.workspaceId, tryIt: body.tryIt === true, ...(body.background === true ? { background: true } : {}), ...(body.noteRun === true ? { noteRun: true } : {}) });
    const verdict = verdicts.get(grant.workspaceId) ?? { allowed: false, reason: "not_premium" };
    if (verdict?.allowed === true) counted.add(body.accessToken);
    return ok({ verdict });
  }

  return {
    handle,
    controls: {
      /** What `/gateway/builtin-model` answers for one workspace. */
      setBuiltinVerdict: (workspaceId, verdict) => verdicts.set(workspaceId, verdict),
      builtinReports: reports,
      builtinStarts: starts,
      builtinRounds: rounds,
      /** Forget which tokens' runs were counted: a test's fixed tokens stand for new runs. */
      resetBuiltinRuns: () => counted.clear(),
    },
  };
}
