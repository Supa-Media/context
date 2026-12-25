/**
 * What only a phone draws, as one small chunk of a split web build (`PhoneViewsEntry.tsx`): the Files drawer, the You
 * page, the menu over a note, and what stands under a folder's title and beside it. The drawer is drawn beside every
 * page of the shell, so all of it is here before a finger can ask for any; a computer never loads it.
 */
export { PhoneFolderButtons, PhoneFolderHead } from "../home/PhoneFolderHead";
export { PhoneFiles } from "./PhoneFiles";
export { PhoneNoteMenu } from "./PhoneNoteMenu";
export { PhoneYou } from "./PhoneYou";
