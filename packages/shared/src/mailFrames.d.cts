/** Types for `mailFrames.cjs`; see that file for the protocol. */

export declare const MAIL_PROTOCOL: "context.mail";
export declare const MAIL_SOCKET_PATH: "/presence/mail";
export declare const MAIL_CHANGES: readonly ["message", "state", "seen"];

export type MailChange = (typeof MAIL_CHANGES)[number];
export type MailClientFrame = { t: "ping" } | { t: "watch" };
export type MailServerFrame =
  | { t: "pong" }
  | { t: "not_served" }
  | { t: "mail"; chat: string; thread: string; at: number; what: MailChange }
  | { t: "asks"; counts: { you: number; directs: number; team: number } };
