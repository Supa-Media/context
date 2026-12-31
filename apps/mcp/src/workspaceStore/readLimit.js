/**
 * Thrown when one ask of the workspace object would read more than its allowance. `message` is the code the caller is
 * answered with: `retry_query` when asking again goes on from here, else the answer is too big to give.
 */
export class ReadLimit extends Error {
  constructor(code = "project_list_too_large") {
    super(code);
  }
}
