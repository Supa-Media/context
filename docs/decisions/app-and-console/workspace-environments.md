# An environment is the workspace's to use, logins included

Seyi (as Dev2), 2026-12-26: "environments on the workspace should be able to be used by everyone including logins". Asked
whether each owner should open theirs once or all should open at once, they chose "Open all of them automatically", with the
card saying that this includes logins others saved while only their own bots could use them. It replaces "only the person who
saved it, for their own bots" in [computer-logins](./computer-logins.md) and in
[bot-runner](./bot-runner.md#bots-share-their-environments-model-sign-ins-supa-300-2026-12-23).

**A card names whose.** `environment: bot-dev` is one's own, as before. `environment: ada/bot-dev` is Ada's
(`bots/ada/environments/bot-dev.md`): its network rule, setup script, variables and repositories, and the logins Ada saved for
it. A name alone never reaches somebody else's, so nothing changes for a bot whose card nobody edits.

The bot's Environment row lists the ones other people with bots here keep, below one's own, when the reader can open their
notes (`packages/bots/screens/page/othersEnvironments.ts`).

**What still holds.**

- **Members of this workspace alone.** The workspace object says whose handle it is and whether that person is a member now
  (`ws.machine.logins` `whose`). Somebody who left lends nothing: no run starts on their logins, and on a computer a run
  already going loses them at its next look, within a second or two. A workspace that can't answer is asked again.
- **The environment alone.** Only entries that person saved for that environment, in this workspace's vault
  (`botRunner/workspaceEnvironments.js` `vaultFor`). Not their other environments, not their bots' own sign-ins, not the rest of
  their vault, and not their mail, calendar or notes: the run's grant is still the bot's own person's.
- **The note must be readable by the bot's person.** An environment whose note they can't open can't be used.
- **Nobody gets the login itself.** It is added to requests by Context on a computer and by Cloudflare in the cloud, as before.
- **The bot's own person still approves what runs on a computer**, card and environment both.
- **Saving, replacing and disconnecting a login stay with the person who saved it.** Removing it is how they stop its use: at
  once on a computer, and from the next run in the cloud.

**What it costs.** Anyone here who may have a bot can use such a login for whatever it allows, as its owner, and it counts
toward its owner's plan. The screens where a login is saved say so.

Reversing it: `apps/mcp/test/workspaceEnvironments.test.mjs` fails.

## OpenRouter billing for an environment

An OpenRouter model key is separate from a network secret. Saving it in the environment pays only for bots selecting
OpenRouter billing. A matching key saved directly on a bot takes precedence. The existing model gateway, spending limits
and approval for a dedicated computer still apply.

This paid credential is private by default. The person who saved it can allow a specific workspace member's cloud bots
to use it through **Manage sharing** or the MCP operation `environment-openrouter-share`. The gateway resolves a handle to
the current workspace member and records that account ID in the sealed metadata for this key. A readable environment and
current membership are still necessary. The grant covers no other environment or login. Removing access, removing the key
or replacing it ends the grant for subsequent starts and renewals. A computer uses only its own person's key.

Covered by `apps/mcp/test/botEnvironmentSignIns.test.mjs` and `apps/mcp/test/machineFlash.test.mjs`.
