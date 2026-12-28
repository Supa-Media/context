import { createContext, useContext } from "react";

/**
 * Whether the chat is a page of the phone rather than a panel beside something else (the mock approved on 2026-12-24):
 * Tex's words stand on the page with no bubble round them, words are 16, and the box is a round one with its own Send.
 */
export const ChatOnPage = createContext(false);
export const useChatOnPage = (): boolean => useContext(ChatOnPage);
