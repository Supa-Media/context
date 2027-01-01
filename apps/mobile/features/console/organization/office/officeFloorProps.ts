import type { CastMember } from "./officeCast";

/** What the office floor draws: the cast at their desks, the mail between them, the hour, and who is selected. */
export interface OfficeFloorProps {
  members: readonly CastMember[];
  /** Mail of the last day, newest first, as member id pairs; the envelopes fly these. */
  pairs: readonly (readonly [string, string])[];
  /** Hours into the day, Eastern: the floor darkens at night. */
  hour: number;
  /** The member whose panel is open, ringed. */
  selected: string | null;
  onPick: (memberId: string) => void;
  /** The wall boards' words: the workspace's name and handle on the big board, a heading and two lines on the green one. */
  board: { title: string; sub: string; heading: string; lines: readonly string[] };
  /** A card over the floor (a replayed day's end), or null. */
  card: { title: string; line: string } | null;
  testID?: string;
}
