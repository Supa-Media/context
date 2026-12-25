/**
 * The calls that always wait for the person's yes to their exact copy
 * (`session.js`): an email (`emailGate.js`), a calendar change
 * (`calendarGate.js`), a Google Chat message (`googleChatGate.js`), a text from their Mac (`sendTextGate.js`), a bug report filed by text (`reportGate.js`), and a
 * standing forward a routine may then use without asking (`forwardRuleGate.js`).
 */

import { EMAIL_TOOL, emailGate } from "./emailGate.js";
import { CALENDAR_TOOL, calendarGate } from "./calendarGate.js";
import { REPORT_TOOL, reportGate } from "./reportGate.js";
import { FORWARD_RULE_TOOL, forwardRuleGate } from "./forwardRuleGate.js";
import { GOOGLE_CHAT_TOOL, googleChatGate } from "./googleChatGate.js";
import { SEND_TEXT_TOOL, sendTextGate } from "./sendTextGate.js";

export const HELD_GATES = Object.freeze({ [EMAIL_TOOL]: emailGate, [CALENDAR_TOOL]: calendarGate, [REPORT_TOOL]: reportGate, [FORWARD_RULE_TOOL]: forwardRuleGate, [GOOGLE_CHAT_TOOL]: googleChatGate, [SEND_TEXT_TOOL]: sendTextGate });
