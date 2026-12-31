/**
 * The open steps of one project's lifecycle that wait on a name with no inbox, for the project's own screens
 * (SUPA-201). An agent reads the same list from `orient { about: "health" }`.
 *
 * `list()` is the host's: every such step in the sheets this reader may open, `[{path, step, stepName, name}]`, or
 * null where it can't be read. A sheet the reader may not open is answered as one with nothing waiting, so asking for
 * it tells nobody it is there.
 */
export async function unreached({ path }, list) {
  const found = await list();
  if (found === null) return { known: false, steps: [] };
  return { known: true, steps: found.filter((each) => each.path === path).map(({ step, name }) => ({ step, name })) };
}

export const unreachedSchema = () => ({
  type: "object",
  properties: { path: { type: "string", minLength: 1, maxLength: 512, description: "The project's lifecycle sheet." } },
  required: ["path"],
  additionalProperties: false,
});
