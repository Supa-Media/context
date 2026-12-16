import { createContext, useContext, type ReactNode } from "react";

/**
 * A Seats tab for the bot panel, handed down by whoever knows the bot's seats: the office's side panel
 * (`orgPage/OrgSidePanel.tsx`) gives the seats and assistant powers editor, as Dev2's approved mock draws it (Activity,
 * Mail, Seats, Setup). The Bots page gives none, and its panel has no Seats tab.
 */
const BotPanelSeats = createContext<ReactNode | null>(null);

export const BotPanelSeatsProvider = BotPanelSeats.Provider;

export function useBotPanelSeats(): ReactNode | null {
  return useContext(BotPanelSeats);
}
