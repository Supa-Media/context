import { PageWaiting } from "@context/sdk/page";

/**
 * A note on its way, drawn where the note will be: quiet, then the #, as every page waits (UI guide, section 7).
 *
 * Owner, 2026-10-11: opening a note "displayed the 'write in markdown' empty file text and then later populates with
 * the actual text … users [might] think for a split second their file has no content." An empty note and one that has
 * not arrived must never look alike, so until the editor holds the note this is drawn, with no editor under it.
 *
 * It was grey bars after 150 ms, which came and went on most opens and were the one loading state of its kind (Seyi,
 * 2027-01-02: "things are kind of jumpy"). The page slides in once the note is there.
 */
export function NoteLoading() {
  return <PageWaiting scrolled words="Opening note" testID="note-loading" />;
}
