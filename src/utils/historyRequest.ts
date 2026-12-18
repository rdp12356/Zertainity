/** Bound history reads, including those waiting on a stalled authentication/fetch layer. */
export async function withHistoryDeadline<T>(
  request: PromiseLike<T>,
  controller: AbortController,
  timeoutMs = 12000,
): Promise<T> {
  let rejectAbort: (() => void) | undefined;
  const cancelled = new Promise<never>((_, reject) => {
    rejectAbort = () => reject(new Error("History request cancelled or timed out"));
    if (controller.signal.aborted) rejectAbort();
    else controller.signal.addEventListener("abort", rejectAbort, { once: true });
  });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await Promise.race([request, cancelled]);
  } finally {
    clearTimeout(timer);
    if (rejectAbort) controller.signal.removeEventListener("abort", rejectAbort);
  }
}
