/** `sessionNotes.js` for work that starts outside a tool call, whose saves are the session's own calls. Apart from it, as the caller there hands its own. */
import { callToolForSession } from "../tools/session.js";
import { sessionNotes } from "./sessionNotes.js";

export const notesOfSession = (store, session) => sessionNotes(store, session, callToolForSession);
