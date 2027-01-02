/**
 * Why an owner's share link was not made or changed, in words: what the workspace object refuses with
 * (`apps/mcp/src/workspaceStore/shareLinks.js`), as the app and an agent both say it.
 */
const SHARE_LINK_REFUSALS = Object.freeze({
  not_found: "There is no note or folder at that path.",
  not_shareable: "Only a note or a folder can be shared, and a folder's link is made by saying it is a folder.",
  not_team_visible: "Your team cannot read that note, so a link cannot either. Check the path, and share it with your team before making a link anyone can open.",
  not_team_visible_folder: "Your team cannot read anything in that folder, so a link cannot either. Share the folder with your team first, then make the link.",
  encrypted: "That note is encrypted, so a link anyone can open cannot be made for it. Turn off encryption for the note first, or share it with named people instead.",
  collect_needs_a_note: "A link that collects answers points at one note, not a folder.",
  collect_needs_a_link: "Only a link anyone can open collects answers.",
  too_many: "This workspace has as many links as it can hold. Take one back first.",
  taken: "That name already points at another link in this workspace.",
});

module.exports = { SHARE_LINK_REFUSALS };
