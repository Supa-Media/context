/**
 * The words of a person's delivery line and of the line that says Tex is at work.
 *
 * Pure: no React, no clock. Every string is built here, so the wording is pinned in one place and tested without a
 * renderer. Words only: nothing here builds markup.
 */

export type DeliveryState = "sending" | "sent" | "reading" | "read" | "answered" | "failed" | "stopped" | "queued";

export const TRY_AGAIN = "Try again";
export const QUEUED_SENTENCE = "Tex will read this next";
export const STOPPED_TOAST = "Stopped. Tex keeps what it already did.";
/** What the chat says while a turn is open. Never the steps Tex takes, nor how long it has been (Dev, 2026-12-24). */
export const TEX_WORKING = "Tex is working on it";
/** The same line once the turn has run for `LONG_TURN_MS`, so a slow answer does not look like a stuck one. */
export const TEX_STILL_WORKING = "Still working. This may take a while.";
export const LONG_TURN_MS = 60_000;

/** The word after the time on a person's line; empty when there is none. */
export function deliveryWord(state: DeliveryState): string {
  switch (state) {
    case "sending":
      return "Sending…";
    case "sent":
      return "Delivered";
    case "reading":
      return "Read";
    case "read":
      return "Read";
    case "answered":
      return "Answered";
    case "stopped":
      return "Stopped";
    case "queued":
      return "Delivered";
    case "failed":
      return "";
  }
}

export function failedSentence(atLabel: string): string {
  return `Tex didn't answer this. It hit an error at ${atLabel}.`;
}
