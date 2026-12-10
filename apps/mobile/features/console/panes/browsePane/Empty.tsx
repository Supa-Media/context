import { EmptyState } from "../../../design/components/EmptyState";

/**
 * Nothing open in this workspace yet: the shared empty state (guide section 7,
 * Sayo's pick: the # mark, three words, no card), naming the workspace in the
 * muted line so the person still knows where they are.
 */
export function Empty({ contextLabel }: { contextLabel: string }) {
  return (
    <EmptyState
      headline="Choose a note"
      detail={`${contextLabel}: choose a note to read or edit it. Right-click any row, or press and hold on a phone, for everything you can do to it.`}
    />
  );
}
