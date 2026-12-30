import type { OpeningNotice } from "./fileBrowser/openingNotice";
import { Confirm } from "./Dialogs";

/**
 * The dialog before a copy, a move or an archive that lets somebody new open something (`useOpeningNotice`). After a
 * yes it stays, busy, while that is checked once more; if the people have changed, its sentence does, and is read out.
 */
export function OpeningNoticeDialog({ notice }: { notice: OpeningNotice | null | undefined }) {
  if (notice == null) return null;
  const { body, ...rest } = notice;
  return <Confirm {...rest} line={body} />;
}
