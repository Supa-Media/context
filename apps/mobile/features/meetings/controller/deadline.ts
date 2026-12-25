/**
 * Wait for `work`, or for `ms`, whichever is first. A timeout, not a
 * cancellation: `work` goes on, and whatever it has not finished is in the
 * spool by then.
 */
export async function withDeadline(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      work,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
