/** What the guest page says when a code didn't go or didn't open anything (`GuestNoteScreen.tsx`). */

export type GuestStartStatus = "sent" | "invalid_phone" | "too_many" | "unavailable" | "failed";
export type GuestVerifyStatus = "ok" | "wrong" | "too_many" | "unavailable";

/** What the number step says when the code didn't go. `null` when it went. */
export function guestStartError(status: GuestStartStatus): string | null {
  switch (status) {
    case "sent":
      return null;
    case "invalid_phone":
      return "That doesn't look like a phone number. Include the country code if it isn't a US number.";
    case "too_many":
      return "Too many codes for this number just now. Wait a few minutes and try again.";
    case "unavailable":
      return "Codes can't be texted right now. Ask whoever is in the chat to try again later.";
    default:
      return "The code didn't send. Try again.";
  }
}

/** What the code step says when the code didn't open anything. `null` when it did. */
export function guestVerifyError(status: GuestVerifyStatus): string | null {
  switch (status) {
    case "ok":
      return null;
    case "wrong":
      return "That code didn't work. Check the newest text, or send a new code.";
    case "too_many":
      return "Too many tries for this number. Wait a while and send a new code.";
    default:
      return "This number isn't in a group chat with Tex that can open notes here. Use the number you text the group from.";
  }
}
