import type { usePhoneSpeech as onPhone } from "./usePhoneSpeech";

/** A browser listens with its own engine (`engine.web.ts`). */
export const usePhoneSpeech: typeof onPhone = () => null;
