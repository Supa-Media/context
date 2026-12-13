/**
 * The one-time ticket a shell command carries to `PUT /api/image-upload` and
 * `PUT /api/bot-hook`, read from its own header.
 *
 * Why its own header (Bug Basher, 2026-12-12, problem 16957544): a bot box's
 * egress proxy puts the bot's own MCP token in place of any `Authorization`
 * header bound for the gateway's host, so a ticket sent as
 * `Authorization: Bearer <ticket>` never arrives and every upload answered 401.
 * `X-Upload-Ticket` passes through untouched. When it is present it is the
 * ticket, whatever `Authorization` holds; without it, `Authorization: Bearer`
 * is still read, so a command printed before this change keeps working.
 * Either way the value must still look like a ticket, and only the control
 * plane can spend it.
 */

export const UPLOAD_TICKET_HEADER = "X-Upload-Ticket";

/** The ticket the request carries, or "" when it carries none. */
export function uploadTicketFrom(request) {
  const own = request.headers.get(UPLOAD_TICKET_HEADER);
  if (own !== null) return own.trim();
  return /^Bearer (\S+)$/.exec(request.headers.get("authorization") || "")?.[1] ?? "";
}
