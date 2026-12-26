/** `cloudflare:workflows` for a simulated day: the one error that ends a step's tries (`../workflows.mjs`). */
export class NonRetryableError extends Error {
  constructor(message, name = "NonRetryableError") {
    super(message);
    this.name = name;
  }
}
