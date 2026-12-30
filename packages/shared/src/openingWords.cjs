/**
 * Who a copy, a move or an archive will newly open something to, in the sentences the app's notice says and AI clients
 * pass on (approved by Product and Design, 2026-12-24). The people come from the control plane (`lib/nodes/opening.ts`).
 */
"use strict";

/** The names said before "and N others". */
const MAX_NAMED = 3;

/** Everybody at once, as the control plane names them: a small letter after another name. */
const inside = (name) => (name === "Everyone in this workspace" || name === "All Context users" ? `${name[0].toLowerCase()}${name.slice(1)}` : name);

/** "Ann", "Ann and Ben", "Ann, Ben and Cy", "Ann, Ben, Cy and 2 others". */
function peopleLine(names, others) {
  const parts = [...names.slice(0, MAX_NAMED).map((name, at) => (at === 0 ? name : inside(name))), ...(others > 0 ? [others === 1 ? "1 other" : `${others} others`] : [])];
  return parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** What they will be able to open. Never "all" or "everything" unless each of them can. */
function openedLine(action, shape, all) {
  if (shape === "several") return all ? "all of these" : "some of these";
  if (shape === "one") return action === "copy" ? "the copy" : "it";
  const inside = action === "copy" ? "in the copy" : `in the folder you're ${action === "archive" ? "archiving" : "moving"}`;
  return all ? `everything ${inside}` : `some of what's ${inside}`;
}

/** That a move takes it out of where it is. `left`: the old folder's name, or null where it isn't one, or isn't said. */
function leftLine(shape, left) {
  if (shape === "several") return `They will no longer be in ${left ?? "their old folders"}.`;
  return `It will no longer be in ${left ?? "its current folder"}.`;
}

/** The people, where they aren't named: by the folder it goes to, as the person sees it. */
function unnamedLine(action, places, beside) {
  if (action === "archive") return "People who can open the Archive";
  if (beside) return "People who can open this folder";
  return places > 1 ? "People those folders are shared with" : "People that folder is shared with";
}

/**
 * The notice's text for `readers`. `shape`: one note, one folder, or several things. `places`: how many folders they go
 * to. `left`: as in `leftLine`, said only where `readers.leaves`. `beside`: a duplicate, made in
 * the same folder. Without names, the people are said by the folder alone.
 */
function openingSentence(action, readers, { shape, places = 1, left = null, beside = false }) {
  const unnamed = !readers.chat && (readers.names === null || readers.names.length === 0);
  const who = readers.chat ? "Everyone in that group chat" : unnamed ? unnamedLine(action, places, beside) : peopleLine(readers.names, readers.others);
  const what = unnamed && action === "archive" && shape === "several" && readers.all ? "them" : openedLine(action, shape, readers.all);
  const opens = `${who} will be able to ${readers.chat ? "see" : "open"} ${what}.`;
  return readers.leaves === null || action === "copy" ? opens : `${opens} ${leftLine(shape, left)}`;
}

module.exports = { openingSentence, peopleLine };
