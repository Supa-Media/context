/**
 * What the app's pages say and do, for those whose look was changed on purpose: a meeting, the lists, the tab, the not saved notice,
 * the next meeting card and the questions before a meeting starts (SUPA-543). Their colours, sizes and icons are no longer
 * the old pages', so those are compared by their words, their controls and what each is called. `CHANGED` is every
 * difference left, and one that is not there fails. It goes with the old pages.
 */
export const REDRAWN = new Set(["a meeting", "all meetings", "the phone's Meetings page", "the Meetings tab", "the not saved notice", "the next meeting card", "starting a meeting"]);

const CHANGED: readonly (readonly [RegExp, string])[] = [
  // Nothing to list: a heading over the sentence, and a way out of a search that found nothing.
  [/^"No meetings yet\. (Record one and it is kept here\.)"$/gm, 'role=heading\n"No meetings yet"\n"$1"'],
  [/^"No meetings match\."$/gm, 'role=heading\n"No meetings match"\nrole=button data-testid=meetings-clear aria-label=Show all meetings tabindex=0\n"Show all meetings"'],
  // One still being discarded was said to be unsaved.
  [/(aria-label=Removal pending, .*)Not saved yet/g, "$1Not discarded yet"],
  [/(^"Removal pending"$(?:\n.*){0,8}?\n")Not saved yet"$/gm, '$1Not discarded yet"'],
  // A phone's page that has not been read yet was a blank box.
  [/^data-testid=meetings-loading$/gm, "role=status data-testid=meetings-loading aria-label=Loading your meetings"],
  // A length is read aloud in the words it is written in, and a meter, which has no words, is passed over.
  [/(aria-label=Open the note for .*?, \d+)m /g, "$1 min "],
  [/^data-testid=(aside-live|meeting)-level$/gm, ""],
  // A calendar signed out has its own way back, where the page can offer one.
  [/^"Reconnect (.*) in Settings › Connected apps\."$/gm, '"Signed out of $1."\nrole=link data-testid=aside-today-reconnect-go aria-label=Reconnect in Settings tabindex=0\n"Reconnect"'],
  // The tab says what is left to do, as every meeting's list does.
  [/^(role=link data-testid=aside-meeting-row-.*|"\d+:\d+ [AP]M · .*)· Not filed yet/gm, "$1· Writing the summary…"],
  [/^role=button (data-testid=stranded-bar-retry .*)\n"Retry"$/gm, 'role=link $1\n"Try again"'],
  // A page with no meeting on it says so under a heading.
  [/^data-testid=meeting-(dead-link|missing)$/gm, "data-testid=meeting-$1\nrole=heading"],
  // A device that keeps nothing is not said to keep what is recorded.
  [/^"Record one and it is kept here\."\n(?=[^]*^"This browser is private)/gm, ""],
  // One still being discarded says so, and has the press it asked for.
  [/^"Removal pending\. Try Discard again\."$/gm, 'role=heading\n"Discarding this meeting"\nrole=note data-testid=meeting-discarding\n"Not discarded yet"\n"Some of it is still on this device."\nrole=button data-testid=meeting-discard-again aria-label=Try discarding this meeting again tabindex=0\n"Try again"'],
  // Nothing in it: no transcript of so many minutes under the words that say so.
  [/(^"Nothing was recorded and no notes were typed\."$[^]*)^role=button data-testid=meeting-transcript-toggle .*\n"Transcript"\n"18 min"$/gm, "$1"],
  // The folder it went to, where a whole path broke in the middle of the file's name.
  [/^"(meetings\/2026-12)\/2026-12-29-crew-meeting\.md"$/gm, '"$1"'],
  // While it ends there is nothing to pause.
  [/^role=button data-testid=meeting-pause .*aria-disabled=true.*\n"Pause"$/gm, ""],
  // Nothing is being written while the meeting is refused.
  [/("This meeting has not left the device"[^]*)"Writing the summary…"/g, '$1"The summary is written once the meeting is sent."'],
  [/A meeting is written into your own context, and you do not have one yet\./g, "A meeting is kept in your personal workspace, and you do not have one yet."],
];
/** Said by the new page alone, or no longer on a phone alone, and asked of by name in `rebuilt.test.ts` and `page.test.ts`. */
const ADDED = '[data-testid="meetings-elsewhere"], [data-testid="meeting-opening"], [data-testid="meeting-facts"] + [data-testid="meeting-edit-note"]';

const NAMED = ["role", "data-testid", "aria-label", "aria-disabled", "aria-selected", "aria-checked", "tabindex", "placeholder"];

function outline(node: Node): string[] {
  if (node.nodeType === 3) return [`"${node.textContent}"`];
  const element = node as Element;
  if (element.matches(ADDED) || (element.matches('[data-testid="meeting-foot"]') && element.textContent!.startsWith("Typed notes"))) return [];
  // An icon says nothing aloud.
  if (element.getAttribute("aria-hidden") === "true") return [];
  const names = NAMED.flatMap((name) => (element.hasAttribute(name) ? [`${name}=${element.getAttribute(name)}`] : []));
  return [...(names.length > 0 ? [names.join(" ")] : []), ...[...element.childNodes].flatMap(outline)];
}

export const said = (parts: readonly Element[]): string[] => parts.flatMap(outline);
/** What the old page says and does, with every change there is made to it. */
export const saidNow = (old: readonly string[]): string[] => CHANGED.reduce((text, [was, is]) => text.replaceAll(was, is), old.join("\n")).split("\n").filter((line) => line !== "");
