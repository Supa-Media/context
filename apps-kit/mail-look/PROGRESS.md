# Mail screens

All four steps passed on the first proof. Nothing is parked.

Mail now declares what its controls, page layout, sender pictures, chat, editor, voice, comments and attachments need. The console supplies the editor lookup and loads the phone pickers, storage, sharing and hidden browser on demand. The web picker and native comment stub are unchanged.

Each proof passed the mobile typecheck, 24 SDK checks, 1,041 tests in 101 suites, and lint. Separate checks covered editor remounts with a stub comment command and file or byte sharing with mock native services. No physical phone was tested.

## Review and integration

Fresh reviewers found no reproducible faults. Testers flagged dialog variants, unnamed senders, late editor mounts and native loading. Typechecking caught missing project comment faces and callback differences before proof.

At the join, check the data branch against this one. An in-memory check with data commit `84863b345` found two mismatches in the console checks for `useNoteComments` and `NoteEditor`. The workspace and editor props narrow on that branch. The data worker confirmed they will break the circular reference by declaring the carried value in `NoteEditorProps.texInNote`. The lead has been notified. Repeat the combined typecheck after both halves land together.

## Lead review

The phone test now supplies entire native modules. Jest did not mount the page with direct dynamic imports. Selecting the wrong browser export now fails the large photo case, and all 18 attachment tests passed with the correct export. No assertions changed. Mail carries the speech service as an object without exposing its methods.
