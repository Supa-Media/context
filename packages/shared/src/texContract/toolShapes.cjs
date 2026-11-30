"use strict";
/**
 * One shape of a listed set: `all` as it is, `v1` (the older names) or `v2` (the six). The gateway's own rule
 * (`tools/advertised.js` `toolsOfShape` calls it with its live sets), so Tex reads the other shapes off one `all`.
 */
function toolsOfShapeBy({ unlisted, v2, v2Only }, all, shape = "v2") {
  if (shape === "all") return all;
  // Last, so that everything above still reasons about the whole surface: an unlisted tool is one the server stopped
  // recommending, not one it stopped answering.
  const listed = all.filter((tool) => !unlisted.has(tool.name));
  return shape === "v1" ? listed.filter((tool) => !v2Only.has(tool.name)) : listed.filter((tool) => v2.has(tool.name));
}

module.exports = { toolsOfShapeBy };
