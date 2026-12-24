/**
 * `GET /presence/mail`: the Agent Mail page's live socket, kept by the workspace's object
 * (`workspaceStore/mailRows/live.js`, SUPA-292). Who may open one is decided as for the live file tree
 * (`readerSocket.js`), and it lives at most five minutes before the page comes back through here.
 */

import { MAIL_PROTOCOL, MAIL_SOCKET_MAX_MS, MAIL_SOCKET_PATH } from "../../../../packages/shared/src/mailFrames.cjs";
import { MAIL_READER_HEADER, MAIL_SOCKET_PATH as OBJECT_PATH } from "../workspaceStore/mailRows/live.js";
import { actorFor } from "../context/identity.js";
import { speakersOf } from "../tools/notes/botCards.js";
import { openReaderSocket } from "./readerSocket.js";

export { MAIL_SOCKET_PATH };

const SOCKET = Object.freeze({
  path: MAIL_SOCKET_PATH,
  objectPath: OBJECT_PATH,
  header: MAIL_READER_HEADER,
  protocol: MAIL_PROTOCOL,
  maxMs: MAIL_SOCKET_MAX_MS,
  unavailable: "mail_unavailable",
  // Whose asks to count: mail names a person by their `@handle`, now or before.
  who: (session) => ({ handles: speakersOf({ actor: actorFor(session) }), ...(typeof session.grantId === "string" ? { grantId: session.grantId } : {}) }),
});

export const handleMailSocket = (request, env, address, deps) => openReaderSocket(request, env, address, SOCKET, deps);
