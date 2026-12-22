const DEFAULT_SKEW_MS = 60_000;

/** A cached access token is only reused if it stays valid for at least `skewMs` more. */
export function isTokenUsable(expiresAt: number, now: number = Date.now(), skewMs = DEFAULT_SKEW_MS): boolean {
  return expiresAt > now + skewMs;
}

export function expiryFromNow(expiresInSeconds: number, now: number = Date.now()): number {
  return now + expiresInSeconds * 1000;
}
