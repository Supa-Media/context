/**
 * Whether a bot's page draws the controls for a bot on Tex's system (SUPA-367): the reader has `bots.on-tex`, and the
 * bot's card says `system: tex`. A bot still on the bot runner keeps the page it has, flag or no flag, because the new
 * rows write lines its runner would read as "not mine to start".
 */

import { createContext, useContext } from "react";
import { systemOf } from "@context/shared/src/texContract/engineChoice.cjs";
import { useFlagWhereConnected } from "../../../../flags/useFlag";

export const BOTS_ON_TEX_FLAG = "bots.on-tex";

/** Turns the page on where there is no account to read a flag from: the e2e fixture and tests. */
export const BotsOnTexPreview = createContext(false);

export function useBotOnTex(props: Record<string, unknown> | null | undefined): boolean {
  const flag = useFlagWhereConnected(BOTS_ON_TEX_FLAG);
  const preview = useContext(BotsOnTexPreview);
  return (flag || preview) && systemOf(props?.system) === "tex";
}
