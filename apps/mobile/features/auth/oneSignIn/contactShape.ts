import { DEFAULT_COUNTRY_ISO, composePhone, countryByIso, countryOfNumber } from "../phoneCountries";

/**
 * The one "Phone or email" field (step 3 sketch): what was typed decides which of today's flows runs.
 * An `@` is an address; seven or more digits with only phone punctuation is a number; anything else is
 * not yet either, and the main button waits.
 */
export type ContactShape = "email" | "phone" | "unknown";

const PHONE_CHARACTERS = /^[+\d\s().-]+$/;

export function contactShape(raw: string): ContactShape {
  const typed = raw.trim();
  if (typed.includes("@")) return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(typed) ? "email" : "unknown";
  if (PHONE_CHARACTERS.test(typed) && typed.replace(/\D/g, "").length >= 7) return "phone";
  return "unknown";
}

/** The `+<code><number>` the server takes: a typed `+` picks its own country, else the field's default (US). */
export function phoneFromTyped(raw: string): string {
  const typed = raw.trim();
  return composePhone(countryOfNumber(typed) ?? countryByIso(DEFAULT_COUNTRY_ISO), typed);
}

/** A number as people read it: `+15555550100` is "(555) 555-0100"; any other country keeps its `+` form. */
export function phoneForDisplay(e164: string): string {
  const us = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return us === null ? e164 : `(${us[1]}) ${us[2]}-${us[3]}`;
}
