/**
 * Who takes a web link pressed in a note before it leaves the app. A page open inside Agent Mail opens a link to
 * another note beside the chat (Seyi, 2026-12-23: "I want it to show up in the mail view, and not take me to the
 * console"). Null everywhere else, where a web link opens as it always has.
 */

import { createContext, useContext } from "react";

/** True when the link was opened here, so nothing else should open it. */
export type LinkTaker = (url: string) => boolean;

const LinkTakerContext = createContext<LinkTaker | null>(null);
export const LinkTakerProvider = LinkTakerContext.Provider;
export const useLinkTaker = (): LinkTaker | null => useContext(LinkTakerContext);
