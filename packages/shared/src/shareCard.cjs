/**
 * Which picture a share link shows, by name: one of a fixed set the edge holds (`infra/router/src/preview/shareCards.ts`),
 * so a link's card needs no render, and its name says only what the link opens.
 */
const { hashTitle } = require("./cardHash.cjs");
const { poseOf } = require("./notePreview.cjs");

/** What Tex does when a note's title fits none of his poses. Not waving, which is the invite's. */
const ANY_NOTE = ["reading", "coffee", "idea"];

/** Tex acting out the note's title, or one of three poses picked by it, so a title always gets the same one. */
const notePose = (title) => poseOf(title, "") ?? ANY_NOTE[parseInt(hashTitle(title), 16) % ANY_NOTE.length];

/** The picture of a link that opens a `note`, a `folder` or a `form`. */
const shareCardNameOf = (kind, title) => (kind === "note" ? `note-${notePose(title)}` : kind);

/** A page's cover by its stored leaf, as a card's address says it: another cover is another address. `-w` is a wide one. */
const coverVersion = (leaf) => hashTitle(`cover:${leaf}`) + (leaf.startsWith("card-") ? "-w" : "");

module.exports = { notePose, shareCardNameOf, coverVersion };
