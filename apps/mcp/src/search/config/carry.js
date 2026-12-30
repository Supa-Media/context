/** What search's steps share (`nodes.js`, `rerankStep.js`). */

/** A workspace name with the leading `@` and case dropped, so `@Kiln-Guild` and `kiln-guild` compare equal. */
export const bareName = (name) => String(name).replace(/^@/, "").toLowerCase();

/** What every step after `open` hands on: the search as asked, and each workspace's state so far. */
export const carry = (input, workspaces, more = {}) => ({
  query: input.query,
  prefix: input.prefix,
  several: input.several,
  ...(typeof input.boost === "string" ? { boost: input.boost } : {}),
  ...(input.askerFirstPerson === true ? { askerFirstPerson: true } : {}),
  workspaces,
  unreached: input.unreached,
  ...more,
});
