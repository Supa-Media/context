/**
 * The pictures behind `/og/share-<name>.png` (`preview/shareCards.ts`), bundled
 * as bytes so a crawler never waits on an upstream. Drawn by
 * `scripts/render-share-cards.mjs`.
 */

import type { ShareCard } from "./preview/shareCards";
import folder from "./og-share-folder.png";
import form from "./og-share-form.png";
import noteWaving from "./og-share-note-waving.png";
import noteReading from "./og-share-note-reading.png";
import noteChecklist from "./og-share-note-checklist.png";
import noteCoffee from "./og-share-note-coffee.png";
import noteIdea from "./og-share-note-idea.png";
import noteTrip from "./og-share-note-trip.png";
import notePainting from "./og-share-note-painting.png";
import noteCalendar from "./og-share-note-calendar.png";
import noteMoney from "./og-share-note-money.png";
import noteCooking from "./og-share-note-cooking.png";

export const SHARE_CARD_IMAGES: Readonly<Record<ShareCard, ArrayBuffer>> = {
  folder,
  form,
  "note-waving": noteWaving,
  "note-reading": noteReading,
  "note-checklist": noteChecklist,
  "note-coffee": noteCoffee,
  "note-idea": noteIdea,
  "note-trip": noteTrip,
  "note-painting": notePainting,
  "note-calendar": noteCalendar,
  "note-money": noteMoney,
  "note-cooking": noteCooking,
};
