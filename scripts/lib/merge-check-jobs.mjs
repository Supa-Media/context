/**
 * How merge-check.yml's jobs may depend on each other, for check-workflow-triggers.mjs (rule P). GitHub counts a skipped
 * required check as a pass, so the required job, `merge-check`, always runs and waits for every other job, and no other
 * job may be skipped by an `if:` or by another's failure.
 */
export function mergeCheckProblem(text) {
  const at = text.search(/^jobs:/m);
  const jobs = [...text.slice(at).matchAll(/^  ([\w-]+):[ \t]*\n((?:(?: {4}.*| *#.*|[ \t]*)\n)*)/gm)].map(([, id, body]) => ({ id, body }));
  const say = (body, key) => new RegExp(`^    ["']?${key}["']?:[ \\t]*(.*)$`, "m").exec(body)?.[1].trim();
  const others = jobs.filter(({ id }) => id !== "merge-check");
  const loose = others.find(({ body }) => say(body, "if") !== undefined || say(body, "needs") !== undefined || say(body, "continue-on-error") !== undefined);
  if (loose) return `its \`${loose.id}\` job has a job-level \`if:\`, \`needs:\` or \`continue-on-error:\`, so a part of the check could be skipped or ignored.`;
  const named = others.find(({ body }) => /^Merge check$|\$\{\{/.test((say(body, "name") ?? "").replace(/["']/g, "")) && say(body, "name") !== "${{ matrix.part }}");
  if (named) return `its \`${named.id}\` job could report under the required name, Merge check.`;
  const last = jobs.find(({ id }) => id === "merge-check")?.body;
  if (last === undefined) return undefined;
  if (say(last, "continue-on-error") !== undefined) return "its required job has `continue-on-error:`, so it could pass having failed.";
  const [when, needs] = [say(last, "if"), say(last, "needs")];
  if (others.length === 0 && when === undefined && needs === undefined) return undefined;
  if (when !== "${{ always() }}") return "its required job must say `if: ${{ always() }}` when it waits for others. A job that is skipped reports as passed, so the one required check could pass having run nothing.";
  const waits = /^\[(.*)\]$/.exec(needs ?? "")?.[1].split(",").map((id) => id.trim()) ?? [];
  const unread = others.filter(({ id }) => !waits.includes(id)).map(({ id }) => id);
  return unread.length > 0 ? `its required job does not wait for ${unread.join(", ")}, which could fail unseen.` : undefined;
}
