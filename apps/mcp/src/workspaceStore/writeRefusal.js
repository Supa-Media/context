/** The refusal a write op throws for a body that is not a write (`serveWrites.js` answers it 422). Its own module, so
 * the op modules (`writeOps.js`, `treeWrites.js`) can share it without importing each other. */
export class WriteOpRefused extends Error {
  constructor(message) {
    super(message);
    this.name = "WriteOpRefused";
  }
}

/**
 * A batch op that stopped part way (`ws.write.moveMany`): thrown inside the op's transaction so every change the batch
 * had made rolls back with it, and answered as `answer` (`serveWrites.js`), never as a 422: the batch was a write, one
 * item of it was refused.
 */
export class WriteBatchStopped extends Error {
  constructor(answer) {
    super("the batch stopped");
    this.name = "WriteBatchStopped";
    this.answer = answer;
  }
}
