/**
 * The one-time ticket a shell command carries to `/api/image-upload`, `/api/bot-hook` and `/api/bot-helper`.
 *
 * The commands send it as `X-Context-Ticket: <ticket>`, a header of its own. A bot box's egress proxy puts the
 * box's own MCP token in place of `Authorization` on the gateway's host (Bug Basher, 2026-12-12: a PUT with a
 * well-formed `Authorization: Bearer <ticket>` arrived as something else and got 401), so the ticket can't ride
 * there. `Authorization: Bearer <ticket>` is still read when the header is absent, for commands printed before.
 */

export const TICKET_HEADER = "X-Context-Ticket";

const TICKET_PATTERN = /^[A-Za-z0-9_-]{16,256}$/;

/** The ticket, or "" when neither header holds a well-formed one. Our own header wins over Authorization. */
export function commandTicket(request) {
  const own = (request.headers.get(TICKET_HEADER) || "").trim();
  if (own !== "") return TICKET_PATTERN.test(own) ? own : "";
  const bearer = /^Bearer (\S+)$/.exec(request.headers.get("authorization") || "")?.[1] ?? "";
  return TICKET_PATTERN.test(bearer) ? bearer : "";
}
