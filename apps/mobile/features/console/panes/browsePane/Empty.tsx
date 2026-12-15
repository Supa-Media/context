import { EmptyState } from "../../../design/components/EmptyState";

/**
 * Nothing open in this workspace yet: the shared empty state (guide section 7,
 * Sayo's pick: the # mark, three words, no card). No muted line on any
 * workspace (Steve Jobs, t_p00f, Dec 13 9:59 PM ET).
 */
export function Empty(_props: { contextLabel: string }) {
  return <EmptyState headline="Choose a note" />;
}
