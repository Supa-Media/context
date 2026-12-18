import { createContext, useContext, type ReactNode } from "react";

/** A seat the bot holds, which its panel can mail instead of the bot. */
export type MailSeat = { id: string; title: string };
/** Mail sent to a seat: the conversation it went into, or why it didn't go. */
export type SeatMailSent = { path: string } | { error: string };

/**
 * What the office knows about a bot that the Bots page does not: its seats. The office's side panel
 * (`orgPage/OrgSidePanel.tsx`) hands it down, so the bot panel gets, as Dev2's approved mock draws it, a Seats tab with
 * the seats and assistant powers editor, and mail to the bot's seat before mail to the bot (Dev2, 2026-12-16: "send
 * mail either a bots position or directly to the bot, but position first"). The Bots page hands nothing: no Seats tab,
 * and mail goes to the bot.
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
