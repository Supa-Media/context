/**
 * The control plane's note-mail mailboxes, for the stub: `/gateway/mail/join`,
 * `/get`, `/read` and `/jobs` (the mailboxes joined from a Tex job's turn), kept as `apps/convex/functions/noteMail.ts` keeps them.
 * A mailbox belongs to the grant that joined it; another grant gets nothing.
 *
 * Also `/gateway/machines/pair/approve-grant` (`pair_device`), as `.devices`: the asks it got, and the answer a test
 * sets (`{ name, os }`, or a status for a refusal). A mailbox joined with a `machineId` is one of the person's
 * machines, as `apps/convex/functions/noteMail.ts` keeps it; `.devices.machines` names the ones that exist.
 */

import { MAIL_ROSTER_NAMES, isTexOwnClient } from "../../../../packages/shared/src/texContract/texClients.cjs";

const NAME = /^[a-z0-9][a-z0-9-]{0,23}$/;
/** A person's own Tex's mailbox: "tex", joined from their texts by no job or machine (`noteMail.ts` `isTexBox`). */
const texBox = (row) => row.name === "tex" && !row.jobId && !row.machineId && row.clientId === "context_texts";

export function createMailRoutes(grantForAccessToken, coveredContexts) {
  const mailboxes = new Map();
  // The Tex-in-mail asks the gateway made (`/gateway/mail/tex`), as `apps/convex/functions/noteMail.ts` `askTexMail` takes them.
  const texAsks = [];
  // The hand-overs the gateway asked for (`/gateway/mail/hand-over`), from `setup_bot` and `bind_bot`.
  const handOvers = [];
  const devices = { asks: [], answer: { name: "Claude Code · repo", os: "linux" }, machines: new Map() };
  let counter = 0;
  const view = ({ mailboxId, workspaceId, path, name, readThrough }) => ({ mailboxId, workspaceId, path, name, readThrough });

  // Answers a test sets for the next joins (`{ error: "refused" }`, `{ error: "own_name", name }`), taken in order.
  const joinAnswers = [];

  async function join(body) {
    if (joinAnswers.length) return joinAnswers.shift();
    const grant = await grantForAccessToken(body.accessToken);
    const reach = grant ? coveredContexts(grant).some((entry) => entry.workspaceId === body.workspaceId) : false;
    if (!grant || !reach || !NAME.test(body.name) || body.name === "everyone") return { error: "refused" };
    // Only Tex's own clients join as Tex or the advisor (`noteMail.ts` `joinMailbox`).
    if (MAIL_ROSTER_NAMES.includes(body.name) && !isTexOwnClient(grant.clientId)) return { error: "refused" };
    const same = [...mailboxes.values()].filter(
      (row) => row.workspaceId === body.workspaceId && row.path === body.path && row.name === body.name
    );
    const mine = same.find((row) => row.grantId === grant.grantId);
    const jobId = typeof body.jobId === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(body.jobId) ? body.jobId : undefined;
    if (body.jobId !== undefined && jobId === undefined) return { error: "refused" };
    // A machine must exist, be live and be the joining grant's own person's (`deviceStillLive` in the real one).
    const machine = body.machineId === undefined ? undefined : devices.machines.get(body.machineId);
    if (body.machineId !== undefined && machine?.ownerId !== grant.userId) return { error: "refused" };
    const machineId = machine ? body.machineId : undefined;
    if (mine) {
      if (jobId) mine.jobId = jobId;
      if (machineId) mine.machineId = machineId;
      return { mailbox: view(mine) };
    }
    if (same.length) return { error: "name_taken" };
    const row = {
      mailboxId: `mb_${(++counter).toString(16).padStart(16, "0")}`,
      grantId: grant.grantId,
      userId: grant.userId,
      clientId: grant.clientId,
      ownerWorkspaceId: grant.workspaceId,
      workspaceId: body.workspaceId,
      path: body.path,
      name: body.name,
      readThrough: new Date().toISOString(),
      ...(jobId ? { jobId } : {}),
      ...(machineId ? { machineId } : {}),
    };
    mailboxes.set(row.mailboxId, row);
    return { mailbox: view(row) };
  }

  async function own(body) {
    const grant = await grantForAccessToken(body.accessToken);
    const row = mailboxes.get(body.mailboxId);
    return grant && row && row.grantId === grant.grantId ? row : null;
  }

  /** The answer for `path`, or undefined when it is not a mail route. */
  async function handle(path, body) {
    if (path === "/gateway/mail/join") return join(body);
    if (path === "/gateway/machines/pair/approve-grant") {
      devices.asks.push({ accessToken: body.accessToken, workspaceId: body.workspaceId, code: body.code });
      if (typeof devices.answer.status === "number") return new Response(JSON.stringify({ code: "REFUSED" }), { status: devices.answer.status });
      return devices.answer;
    }
    if (path === "/gateway/mail/leave") {
      // This grant's own joins on the note, all or `name`'s (`noteMail.ts` `leaveMailbox`).
      const grant = await grantForAccessToken(body.accessToken);
      if (!grant) return { error: "refused" };
      const left = [];
      for (const [id, row] of mailboxes) {
        if (row.grantId !== grant.grantId || row.workspaceId !== body.workspaceId || row.path !== body.path) continue;
        if (body.name !== undefined && row.name !== body.name) continue;
        mailboxes.delete(id);
        left.push(row.name);
      }
      return { left: [...new Set(left)] };
    }
    if (path === "/gateway/mail/hand-over") {
      // Another person's joins under the bot's name, held by its earlier logins, move to this login (`noteMail.ts` `handOverBotJoins`).
      const grant = await grantForAccessToken(body.accessToken);
      const reach = grant ? coveredContexts(grant).some((entry) => entry.workspaceId === body.workspaceId) : false;
      if (!reach || !NAME.test(body.name)) return { error: "refused" };
      const from = Array.isArray(body.fromGrants) ? body.fromGrants : [];
      handOvers.push({ workspaceId: body.workspaceId, name: body.name, fromGrants: from });
      let moved = 0;
      for (const row of mailboxes.values()) {
        if (row.workspaceId !== body.workspaceId || row.name !== body.name || row.grantId === grant.grantId || row.userId === grant.userId) continue;
        if (!from.includes(row.grantId)) continue;
        Object.assign(row, { grantId: grant.grantId, userId: grant.userId, clientId: grant.clientId, jobId: undefined, machineId: undefined });
        moved += 1;
      }
      return { moved };
    }
    if (path === "/gateway/mail/get") {
      const row = await own(body);
      return { mailbox: row ? view(row) : null };
    }
    if (path === "/gateway/mail/read") {
      const row = await own(body);
      if (row && Date.parse(body.readThrough) > Date.parse(row.readThrough)) row.readThrough = body.readThrough;
      return { ok: true };
    }
    if (path === "/gateway/mail/jobs") {
      const grant = await grantForAccessToken(body.accessToken);
      const reach = grant ? coveredContexts(grant).some((entry) => entry.workspaceId === body.workspaceId) : false;
      if (!reach) return { mailboxes: [] };
      const rows = [...mailboxes.values()].filter((row) => row.workspaceId === body.workspaceId && row.path === body.path && (row.jobId || row.machineId || texBox(row)));
      return {
        mailboxes: rows.map(({ mailboxId, name, jobId, machineId, grantId, ...row }) => ({
          mailboxId,
          name,
          ...(jobId ? { jobId } : machineId ? { machineId, machineWorkspaceId: devices.machines.get(machineId)?.workspaceId } : texBox({ name, ...row }) ? { texChat: true } : {}),
          own: grantId === grant.grantId,
        })),
      };
    }
    if (path === "/gateway/mail/tex-seat") {
      // Only a group chat's Tex keeps a seat (`noteMail.ts` `texSeatMailbox`), and the stub has no group chats.
      return { mailboxId: null };
    }
    if (path === "/gateway/mail/tex") {
      const grant = await grantForAccessToken(body.accessToken);
      const row = mailboxes.get(body.mailboxId);
      const ok = grant && row && texBox(row) && row.grantId !== grant.grantId && row.workspaceId === body.workspaceId && row.path === body.path;
      texAsks.push({ ...body, accessToken: undefined, answered: ok ? row.ownerWorkspaceId : null });
      return { owner: ok ? row.ownerWorkspaceId : null };
    }
    return undefined;
  }

  return { handle, mailboxes, devices, joinAnswers, texAsks, handOvers };
}
