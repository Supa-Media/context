"use strict";

/**
 * The name a bot joins a note's mail under: lowercase letters, digits and dashes, at most 24 (`mail.cjs`'s `NAME`).
 * Its own module so `botFolders.cjs` reads it without loading `areaBots.cjs`, which loads `areaRoutines.cjs`, which
 * loads `botFolders.cjs`.
 */
function mailJoinName(bot) {
  const word = String(bot ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 24).replace(/-+$/, "");
  return word === "" ? "bot" : word;
}

module.exports = { mailJoinName };
