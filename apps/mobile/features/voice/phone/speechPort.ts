/** Where the box a person is writing in gets its words from speech, in the phone app. Null where it can't. */

import { createContext } from "react";
import type { SpeechPort } from "./speech";

export const SpeechContext = createContext<SpeechPort | null>(null);
