/**
 * Which asks never close by themselves for want of a reply (SUPA-307; Seyi, 2026-12-23: after 3 days, but never an
 * approval, spending or safety). Only an approval is marked as what it is (`mail.approval`), so the rest are told by
 * their words. The words only ever keep an ask open, so the list is wide on purpose: a wrong match leaves an ask where
 * it was, and nothing here may be used to close one.
 */

const KEEPS = [
  // A yes or a review somebody is waiting for.
  /\bapprov(?:e|es|ed|al|als|ing)\b|\bsign(?:ed|ing)?[- ]?offs?\b|\bgo[- ]?aheads?\b|\bgreen[- ]?light\b|\bpermissions?\b|\bauthori[sz](?:e|ed|es|ing|ation)\b|\bconsents?\b|\b(?:may|can|could|shall|should) (?:i|we)\b|\bok(?:ay)? (?:to|if|with)\b|\breview(?:s|ed|ing)?\b/i,
  // Money.
  /[$€£]\s?\d|\b\d[\d,.]*\s?(?:usd|dollars?|eur|euros?|gbp|pounds?)\b|\bspen(?:d|ds|ding|t)\b|\bbudgets?\b|\bcosts?\b|\bpay(?:s|ing|ments?|roll)?\b|\bpaid\b|\binvoices?\b|\bbill(?:s|ing|ed)?\b|\brefunds?\b|\bpurchas(?:e|es|ed|ing)\b|\bbuy(?:s|ing)?\b|\bpric(?:e|es|ing)\b|\bcredits?\b|\btop[- ]?ups?\b|\bsubscriptions?\b|\brenew(?:s|al|als|ing)?\b|\braise the cap\b|\bcap raise\b/i,
  // Safety, privacy and who can get at what.
  /\bsafety\b|\bunsafe\b|\bdanger(?:ous)?\b|\bemergenc(?:y|ies)\b|\bharm(?:ful|ed)?\b|\bprivacy\b|\bprivate\b|\bsecurity\b|\bvulnerab\w+\b|\bbreach(?:es|ed)?\b|\bleak(?:s|ed|ing)?\b|\bsecrets?\b|\bcredentials?\b|\bpasswords?\b|\bapi keys?\b|\baccess\b|\blegal\b|\bcomplian(?:ce|t)\b/i,
  // Work somebody stopped on purpose, or that did not pass.
  /\bon hold\b|\bHOLD\b|\bheld\b|\bfail(?:s|ed|ing|ures?)?\b/i,
];

/** Whether any of these words are of a kind that waits for a person however long it takes. */
export const keepsOpen = (words) => KEEPS.some((kind) => kind.test(words));
