/**
 * Every sentence a refused meeting can put in front of a person.
 *
 * Exported so the suite can assert that the set is closed — see
 * `and neither does the server's own prose, vetted or not`. One readable place
 * for "what can this screen say" is worth more than reusing the server's
 * wording, and the server's wording is written for a file editor: `canSee`
 * refusing a write answers *"That file does not exist."*, which is exactly
 * right in a console and a lie on a meeting card.
 */
export const MEETING_WRITE_SENTENCES = {
  unreachable: "Your workspace could not be reached, so the meeting is being kept here.",
  /** The destination named a context this account cannot reach. */
  unknownContext:
    "This device has not opened the workspace this meeting is going to, so it is being kept here.",
  /** There was no destination, and no workspace to fall back to. */
  noWorkspaceYet:
    "You have not claimed your @name yet, so there is nowhere for this meeting to go. It is being kept here — claim one and it will be filed.",
  noBucket: "That workspace has no storage connected yet, so the meeting is being kept here.",
  signedOut: "This device is signing back in to your workspace, so the meeting is being kept here.",
  unreadableFolder:
    "Your workspace will not take a meeting in that folder at this account's access level. Choose another folder and try again.",
  readOnly: "You can read that workspace but not write to it, so a meeting cannot land there.",
  notAMember: "You are not a member of the workspace this meeting is addressed to any more.",
  unverifiedNote: "The original meeting note could not be verified. Check its location before retrying. A retry can create it again.",
  unwritable: "Your workspace could not save that note.",
  noReadableDate:
    "This meeting's start time is not a date this app can read, so it has no note to be filed under. Copy the note out from this screen.",
  /** `assertOwnTranscript` refused a transcript naming another meeting. */
  contaminatedTranscript:
    "This meeting's transcript could not be verified as its own, so it was not written. Copy your notes out and start again.",
  /** A resumed part's note kept changing under the write. Transient. */
  editedCopy: "A different copy of this meeting has been saved. Copy your notes from this device to keep any missing words.",
  /** The note is finished, and these words were left out of it because somebody may have taken them out. */
  leftOver: "They may have been taken out of the note, so they were not added. Trying again adds them.",
  noteBusy:
    "The note this part is being added to changed while it was being saved, so it is being kept here and will be tried again.",
} as const;
