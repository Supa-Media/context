/**
 * The pictures behind `/og/<name>.png` for the links in `preview/linkCards.ts`,
 * bundled as bytes like the product card so a crawler never waits on an
 * upstream. Drawn by `scripts/render-og-card.mjs`.
 */

import type { LinkCardName } from "./preview/linkCards";
import connectGmail from "./og-connect-gmail.png";
import connectAirtable from "./og-connect-airtable.png";
import connectAtlassian from "./og-connect-atlassian.png";
import connectCalendly from "./og-connect-calendly.png";
import connectClickup from "./og-connect-clickup.png";
import connectLinear from "./og-connect-linear.png";
import connectMicrosoft from "./og-connect-microsoft.png";
import connectMonday from "./og-connect-monday.png";
import connectNotion from "./og-connect-notion.png";
import connectSlack from "./og-connect-slack.png";
import connectTodoist from "./og-connect-todoist.png";
import invite from "./og-invite.png";
import vault from "./og-vault.png";
import texPage from "./og-tex-page.png";
import groupPage from "./og-group-page.png";
import approveComputer from "./og-approve-computer.png";

export const LINK_CARD_IMAGES: Readonly<Record<LinkCardName, ArrayBuffer>> = {
  "connect-gmail": connectGmail,
  "connect-airtable": connectAirtable,
  "connect-atlassian": connectAtlassian,
  "connect-calendly": connectCalendly,
  "connect-clickup": connectClickup,
  "connect-linear": connectLinear,
  "connect-microsoft": connectMicrosoft,
  "connect-monday": connectMonday,
  "connect-notion": connectNotion,
  "connect-slack": connectSlack,
  "connect-todoist": connectTodoist,
  invite,
  vault,
  "tex-page": texPage,
  "group-page": groupPage,
  "approve-computer": approveComputer,
};
