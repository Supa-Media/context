/** Shared by Tex (`agent/production.js`) and Context's meeting summaries (`apps/mcp/src/meetings/summarize.js`). */

/**
 * A setup body cut at its `## <Name>` headings: `{ write: "...", check: "..." }`
 * by lower-cased name. Text before the first heading is the note's own
 * description for people and is never sent. A body with no heading is `{}`.
 *
 * @param {string} prompt a parsed setup's `prompt`
 */
function promptSections(prompt) {
  const sections = {};
  let name = null;
  let lines = [];
  const close = () => {
    if (name !== null && lines.join("\n").trim() !== "") sections[name] = lines.join("\n").trim();
  };
  for (const line of String(prompt ?? "").split(/\r?\n/)) {
    const heading = /^## +(.+?)\s*$/.exec(line);
    if (heading) {
      close();
      name = heading[1].toLowerCase();
      lines = [];
    } else if (name !== null) lines.push(line);
  }
  close();
  return sections;
}

module.exports = { promptSections };
