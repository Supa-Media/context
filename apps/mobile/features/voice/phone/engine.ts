import { phoneEngine as create } from "@context/recordings/phoneDictation";
import { untilTurnedOff } from "./turnedOff";
export { MOST_MS, TYPING_MS, type PhoneEngine } from "@context/recordings/phoneDictation";
export const phoneEngine: typeof create = (recorder, toText, tell) => create(recorder, toText, tell, untilTurnedOff);
