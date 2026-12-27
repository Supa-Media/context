import { MEETING_NOTE, meetingNote } from "./meetingPageFixture";
import type { HomePin, HomeRecent } from "../console/home/homeModel";
import { folder, listing, teamFile, type DemoContextTree } from "../console/placeholderData/treeHelpers";

/** The made-up crew the phone shell is looked at with: the mock's own notes. */

const REFIT = `# Harbor refit plan

The east slip has to be rebuilt before the spring launch. This note is the one place the crew keeps the plan, the costs and who is doing what.

## Why now

The survey found <!--c:lin4-->rot in four of the nine cradle beams<!--/c:lin4-->, and the winch failed its load test in November. Waiting another season means hauling out at the public yard, which costs more than the repair.

## What we will do

Replace the four beams, service the winch and repaint the hull of the workboat while she is out. Details are in [[Slip survey notes]] and [[Paint order]].

- [x] Book the crane for January 9
- [x] Order beams from the mill
- [ ] Approve the paint order
- [ ] Ask Lin about closing the slip for a week

## Week 1

This part is made up to give the note some length. The crew met on the slip, checked the cradle beams, and wrote down what was left to do before the next tide. Nobody had to stay late, and the list for the following week was short enough to fit on the shed door.

## Week 2

This part is made up to give the note some length. The crew met on the slip, checked the winch, and wrote down what was left to do before the next tide. Nobody had to stay late, and the list for the following week was short enough to fit on the shed door.

## Week 3

This part is made up to give the note some length. The crew met on the slip, checked the hull paint, and wrote down what was left to do before the next tide. Nobody had to stay late, and the list for the following week was short enough to fit on the shed door.

## Week 4

This part is made up to give the note some length. The crew met on the slip, checked the rope stock, and wrote down what was left to do before the next tide. Nobody had to stay late, and the list for the following week was short enough to fit on the shed door.

## Week 5

This part is made up to give the note some length. The crew met on the slip, checked the mast fittings, and wrote down what was left to do before the next tide. Nobody had to stay late, and the list for the following week was short enough to fit on the shed door.

## Week 6

This part is made up to give the note some length. The crew met on the slip, checked the anchor chain, and wrote down what was left to do before the next tide. Nobody had to stay late, and the list for the following week was short enough to fit on the shed door.

## Week 7

This part is made up to give the note some length. The crew met on the slip, checked the lamp oil, and wrote down what was left to do before the next tide. Nobody had to stay late, and the list for the following week was short enough to fit on the shed door.

## Week 8

This part is made up to give the note some length. The crew met on the slip, checked the sail covers, and wrote down what was left to do before the next tide. Nobody had to stay late, and the list for the following week was short enough to fit on the shed door.

## Costs

Beams $1,840, crane $650, paint $612, winch service $300. That is $3,402 against a budget of $3,800, so there is <!--c:sam7-->about $400 of room<!--/c:sam7--> for surprises.

## Next steps

Sam leads the beam work on the weekend of January 10. Everyone else paints. If the weather turns, we move one week and tell the harbor office by Thursday.

Harbor paint is kept in the shed.

Paint colours are in [[Paint order]].

\`\`\`comments
lin4 "rot in four of the nine cradle beams"
- 2026-12-24T16:48:00Z @lin: Is the fifth beam safe for another year, or should we do it now while the crane is here?

sam7 "about $400 of room"
- 2026-12-23T16:48:00Z @sam: Keep $150 of this for fixings. We always forget them.
\`\`\`
`;

const PLAIN = (title: string) => `# ${title}\n\nA made-up note, standing in for one of yours.\n`;
const PATHS = {
  refit: "projects/harbor-refit/Harbor refit plan.md",
  survey: "projects/harbor-refit/Slip survey notes.md",
  paint: "projects/harbor-refit/Paint order.md",
  budget: "projects/harbor-refit/Budget 2027.md",
  ideas: "projects/open-day/Ideas for the open day.md",
  rota: "areas/Boat rota.md",
  handbook: "areas/Crew handbook.md",
  winter: "areas/Winter storage checklist.md",
  meeting: MEETING_NOTE,
} as const;

const ALL = Object.keys(PATHS).length;

/** The first `count` of the notes above, with plain ones after them when it asks for more. */
const listed = (count: number): string[] =>
  [...Object.values(PATHS), ...Array.from({ length: Math.max(0, count - ALL) }, (_, at) => `areas/Dock job ${at + 1}.md`)].slice(0, count);

const under = (path: string, count: number) => listed(count).filter((each) => each.slice(0, each.lastIndexOf("/")) === path).map((each) => teamFile(each, { updatedAt: written(each) }));

/** `open` is one of the names above, or nothing for the Notes list; `count` is how many notes there are. */
export function harborTree(open: string | null, count = ALL): DemoContextTree {
  const title = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.\w+$/, "");
  return {
    listings: {
      "": listing("", "team", [folder("inbox", "team"), folder("projects", "team"), folder("areas", "team"), folder("meetings", "team"), folder("resources", "team"), folder("archive", "team")]),
      inbox: listing("inbox", "team", []),
      resources: listing("resources", "team", []),
      archive: listing("archive", "team", []),
      projects: listing("projects", "team", [folder("projects/harbor-refit", "team"), folder("projects/open-day", "team")]),
      "projects/harbor-refit": listing("projects/harbor-refit", "team", under("projects/harbor-refit", count)),
      "projects/open-day": listing("projects/open-day", "team", under("projects/open-day", count)),
      areas: listing("areas", "team", under("areas", count)),
      meetings: listing("meetings", "team", under("meetings", count)),
    },
    notes: Object.fromEntries(listed(count).map((path) => [path, path === PATHS.refit ? REFIT : path === MEETING_NOTE ? meetingNote() : PLAIN(title(path))])),
    defaultSelection: open === null ? "" : open === "projects" ? open : (PATHS[open as keyof typeof PATHS] ?? ""),
    defaultExpanded: ["projects"],
    readOnlyReason: "",
  };
}

/** When each was last written in, by the clock of whoever is looking. */
function written(path: string): number {
  const today = new Date();
  const at = (days: number, hour: number, minute: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - days, hour, minute).getTime();
  const when: Record<string, number> = {
    [PATHS.refit]: Date.now() - 2 * 60_000,
    [PATHS.rota]: Date.now() - 64 * 60_000,
    [PATHS.handbook]: at(6, 9, 0),
    [PATHS.survey]: at(0, 11, 20),
    [PATHS.paint]: at(0, 9, 2),
    [PATHS.meeting]: at(1, 16, 30),
    [PATHS.ideas]: at(1, 10, 15),
    [PATHS.winter]: at(3, 9, 0),
    [PATHS.budget]: at(3, 8, 0),
  };
  return when[path] ?? at(5, 9, 0);
}

/** What the account keeps: the pins, and the notes this person wrote in, by when. */
export function harborPlaces(count = ALL): Record<string, unknown> {
  const all = listed(count);
  const pins: HomePin[] = [PATHS.refit, PATHS.rota, PATHS.handbook].filter((path) => all.includes(path)).map((path) => ({ path, kind: "note" }));
  const recentNotes = all.map((path): HomeRecent => ({ path, at: written(path), editedAt: written(path), kind: "edited" }));
  return { listPins: pins, mostOpened: [], recentNotes };
}
