"use strict";

/**
 * The `@names` a note comment tags (Seyi, 2026-12-02: tagging a bot in a comment should reach that bot). A tag is
 * `@` and a name that starts with a letter or digit, after the start of the line or a character that is not part of
 * a word, an `@` or a `/`, and not followed by a `/`, so an email address (`ada@example.test`) and a path
 * (`@supa/areas/…`) tag nobody. Names come
 * back as mail names (`mailJoinName`), each once, in the order they were written: the workspace object matches them
 * against its bot cards (`apps/mcp/src/workspaceStore/commentTags.js`), and a name that is no bot's is a person's.
 */

const { mailJoinName } = require("./mailJoinName.cjs");

const TAG = /(^|[^\w@/.])@([a-z0-9][a-z0-9_.-]{0,39})(?![a-z0-9_./-])/gi;
/** Tags read from one comment at most: a comment naming more is answered for the first ones. */
const MAX_TAGS = 10;

function commentTags(text) {
  const found = [];
  for (const match of String(text ?? "").matchAll(TAG)) {
    const name = mailJoinName(match[2].replace(/[._-]+$/, ""));
    if (!found.includes(name)) found.push(name);
    if (found.length === MAX_TAGS) break;
  }
  return found;
}

module.exports = { commentTags, MAX_TAGS };
