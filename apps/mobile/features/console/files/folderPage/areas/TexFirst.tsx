/**
 * Tex at the top of the bots list (SUPA-367, the brief's second mock): the bot that comes with your account, above the
 * ones you make. Pressing it opens the person's own chat with Tex, in the right panel on a computer and as its own page
 * on a phone. Drawn only under `bots.on-tex`, and only for a reader who has a Tex.
 *
 * It says no status: nothing here reads whether Tex is answering, and an unread one is never drawn as fine.
 */

import { useCallback, useEffect } from "react";
import { useFrame } from "../../../../app/AppFrame";
import { ListGroup, ListRow, ROW_FACE } from "../../../../design/components/ListRow";
import { useAsideChoice } from "../../../aside/asideChoice";
import { useOpenPanelApp } from "../../../aside/openPanelApp";
import { TexFace } from "../../../faces/TexFace";

/** What the bots list draws for one kind of bot; absent, the list is today's. */
export interface BotsOnTex {
  /** Whether the reader has a Tex of their own to open. */
  readonly tex: boolean;
}

/** The page's title with Tex in its list. */
export const TEX_AND_BOTS = "Tex and your bots";

/** Lists that already went straight to Tex since the app opened: Back from the chat must land on the list, not in it again. */
const wentToTex = new Set<string>();

/** For tests. */
export const forgetWentToTex = () => wentToTex.clear();

/**
 * Somebody with only Tex goes straight to the chat, once per list. `only` is null while the list may still be missing
 * bots: a list half read must not send anybody away from it.
 */
export function useStraightToTex(list: string, only: boolean | null): void {
  const open = useOpenPanelApp();
  useEffect(() => {
    if (only !== true || wentToTex.has(list)) return;
    wentToTex.add(list);
    open("tex");
  }, [list, only, open]);
}

export function TexRow({ others, onOpen }: { /** Whether a bot, or a form, has the panel. */ others: boolean; onOpen: () => void }) {
  const open = useOpenPanelApp();
  const frame = useFrame();
  const [tab] = useAsideChoice();
  const showing = !others && tab === "tex" && frame.density !== "compact" && frame.state.asideOpen && !frame.state.asideFolded;
  const press = useCallback(() => {
    onOpen();
    open("tex");
  }, [onOpen, open]);
  return (
    <ListGroup testID="bots-tex-group">
      <ListRow face={<TexFace size={ROW_FACE} />} title="Tex" sub="Your assistant" picked={showing} onPress={press} testID="bots-tex" />
    </ListGroup>
  );
}
