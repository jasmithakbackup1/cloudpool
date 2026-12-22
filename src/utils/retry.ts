export const MAX_CHUNK_RETRIES = 4;

/** Exponential backoff with jitter: 2s, 4s, 8s, 15s (capped). `attempt` starts at 1. */
export function backoffDelayMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(15_000, 1000 * 2 ** Math.max(1, attempt));
  return base + random() * 400;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
