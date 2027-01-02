import { createContext, useContext, type ReactNode } from "react";

/** A seat the bot holds, which its panel can mail instead of the bot. */
export type MailSeat = { id: string; title: string };
/** Mail sent to a seat: the conversation it went into, or why it didn't go. */
export type SeatMailSent = { path: string } | { error: string };

/**
 * What the office knows about a bot that the Bots page does not: its seats. The office's side panel
 * (`packages/organization/screens/page/OrgSidePanel.tsx`) hands it down, so the bot panel gets the seats and assistant powers editor and mail to
 * the bot's position (Dev2, 2026-12-16: "position first"). The Bots page hands nothing.
 */
export type BotPanelOrg = {
  seats: ReactNode;
  mailSeats: readonly MailSeat[];
  mailSeat: (to: string, text: string) => Promise<SeatMailSent>;
};

const BotPanelOrgContext = createContext<BotPanelOrg | null>(null);

export const BotPanelOrgProvider = BotPanelOrgContext.Provider;

export function useBotPanelOrg(): BotPanelOrg | null {
  return useContext(BotPanelOrgContext);
}
