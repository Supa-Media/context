/**
 * What an area is and what its `about.md` says, for these screens. The rules are the Areas package's
 * (`packages/areas/rules`), which the gateway reads the same notes with. The Areas app also uses that
 * package to read check-ins and work out how each area is doing.
 */

export { PEOPLE_ABOUT, SEAT_KEYS, areaTree, contributionOf, isArea, seatChanges, seatOf } from "@context/areas/rules/seat";
export { fileKind, healthOf, kindCounts, notesUnder, type FileKind, type Health } from "@context/areas/rules/files";
