/** Made-up mail the reader asked for and has back: one done, one that can't be, one not answered yet, one they owe, one they answered that waits to be accepted, and a finished project. */

import { at, thread, type FakeThread } from "./mail";
import type { AskRow } from "../data/types";
import { ME } from "./people";

export const ANSWER_THREADS: FakeThread[] = [
  thread("marlow", ME, "Is the crane booked for Thursday?", [
    [ME, at(9, 12), "Can you book the crane for Thursday morning?", { kind: "ask" }],
    ["marlow", at(11, 40), "The crane is booked for Thursday at 8. It stays until noon.", { kind: "reply", answer: "done" }],
  ], { waiting_on: ME, answer: "done", unread: true }),
  thread("quill", ME, "Paint the buoys before Friday", [
    [ME, at(8, 30), "Please have the buoys painted before Friday.", { kind: "ask" }],
    ["quill", at(12, 5), "The paint comes on Monday. I can do them that day.", { kind: "reply", answer: "cant" }],
  ], { waiting_on: ME, answer: "cant", unread: true }),
  thread("juniper", ME, "Open the gate at ten?", [
    ["juniper", at(13, 1), "Can you open the harbor gate at ten tomorrow?", { kind: "ask" }],
  ], { waiting_on: ME }),
  thread("tansy", ME, "Who has the spare key?", [
    [ME, at(13, 20), "Who has the spare key to the boathouse?", { kind: "ask" }],
  ], { waiting_on: "tansy" }),
  thread("marlow", ME, "Rope for the east pier", [
    ["marlow", at(9, 40), "How much rope does the east pier need?", { kind: "ask" }],
    [ME, at(10, 15), "Sixty meters of the thick one.", { kind: "reply", answer: "done" }],
  ], { waiting_on: "marlow", answer: "done" }),
];

/** A project the reader asked for, which whoever had it marked done: it waits in Needs you to be accepted. */
export const FINISHED_PROJECTS: AskRow[] = [
  { ask: "ob-finished", thread: null, chat: null, title: null, with: [], note: "projects/harbor-signs/about.md", by: "finished", topic: "New signs for the harbor walk", excerpt: "marked it done", from: "marlow", waiting_on: ME, answer: "done", since: at(12, 30), due_at: null, overdue: false, approval: false, source: "comment" },
];
