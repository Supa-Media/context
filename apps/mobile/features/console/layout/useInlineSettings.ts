import { useEffect, useRef } from "react";

/**
 * Whether settings is drawn as a page in the window, and the way it closes
 * when somebody picks a note (R10 and UI guide section 4, Sayo's round, Dec 9).
 *
 * At pointer widths, for a person with an account, settings is drawn where
 * the note would be: the explorer, the rail and the status bar stay, and
 * there is no "‹ Notes" bar of its own. A phone keeps its pushed full page.
 *
 * A page in the window is left the way any page is, by picking a note in the
 * explorer. The note's URL write keeps `?settings=` on purpose (`useNoteUrl`),
 * so a different note while settings is drawn in its place closes settings
 * here. The first render only records the note it opened over.
 */
export function useInlineSettings({
  phone,
  visitor,
  open,
  selectedPath,
  close,
}: {
  phone: boolean;
  visitor: boolean;
  open: boolean;
  selectedPath: string | null | undefined;
  close: () => void;
}): boolean {
  const inline = !phone && !visitor && open;
  const openedOn = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!inline) {
      openedOn.current = undefined;
      return;
    }
    const here = selectedPath ?? null;
    if (openedOn.current === undefined) openedOn.current = here;
    else if (openedOn.current !== here) close();
    // `close` is a fresh closure each render; the note and the mode are what matter.
  }, [inline, selectedPath]); // eslint-disable-line react-hooks/exhaustive-deps
  return inline;
}
