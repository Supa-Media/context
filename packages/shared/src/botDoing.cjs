"use strict";

/**
 * What a bot's turn is doing, by the tool it last called: these words and no others
 * (docs/decisions/note-mail-signs.md). A box and a computer are untrusted, and a call's own words could be about any
 * note, so only the tool's name is taken, and only to look it up here. One not listed says nothing.
 */
const DOING = Object.freeze({
  "context orient": "Reading notes", "context fetch": "Reading notes", "context search": "Searching notes", "context write": "Saving a note",
  "threads start_thread": "Starting a helper", "threads resume_thread": "Starting a helper", "threads nudge_thread": "Checking on its helpers",
  "threads check_work": "Checking on its helpers", "threads find_threads": "Checking on its helpers", "threads read_report": "Checking on its helpers",
  "threads check_pull_request": "Checking a pull request",
});
const WAITING = "Waiting on its helpers";

/** The words for `action` of the tool server `tool`, or null. */
const doingOf = (tool, action) => (Object.hasOwn(DOING, `${tool} ${action}`) ? DOING[`${tool} ${action}`] : null);

module.exports = { DOING, WAITING, doingOf };
