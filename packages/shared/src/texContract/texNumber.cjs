/**
 * Tex's number: the one line people are told to text. It is configuration, not code: each deployment reads it from its
 * own `TEX_NUMBER` setting (an E.164 number), so this public repository carries no real line and moving Tex to a new
 * line changes no source. Tex keeps its own copy in Supa-Media/tex.
 */
"use strict";

/** The configured number when it is one E.164 number, else null (unset, or anything that isn't a number). */
function readTexNumber(value) {
  const number = typeof value === "string" ? value.trim() : "";
  return /^\+[1-9]\d{6,14}$/.test(number) ? number : null;
}

/** "+1 (415) 555-0100" for a US number; any other number as given. */
function formatNumber(number) {
  const us = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(String(number));
  return us ? `+1 (${us[1]}) ${us[2]}-${us[3]}` : String(number);
}

module.exports = { readTexNumber, formatNumber };
