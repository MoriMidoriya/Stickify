import { ApiError } from "./errors";

/**
 * Request guards for the API routes: same-origin enforcement and a
 * best-effort rate limit.
 */

function requestHost(request: Request): string {
  return (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "")
    .split(",")[0]
    .trim()
    .toLowerCase();
}

function hostOf(value: string | null): string | null {
  if (!value) return null;
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Only this site's own pages may call the API. Without this the proxy would be
 * a free relay for any other website to hot-link through.
 *
 * Browsers attach Sec-Fetch-Site to every request; older ones at least send
 * Origin or Referer. Clients that send none of the three are refused.
 */
export function assertSameOrigin(request: Request): void {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite) {
    if (fetchSite === "same-origin") return;
    throw new ApiError("FORBIDDEN", "This endpoint can only be used from the Stickify site.");
  }

  const host = requestHost(request);
  const origin = hostOf(request.headers.get("origin"));
  const referer = hostOf(request.headers.get("referer"));
  const claimed = origin ?? referer;
  if (host && claimed === host) return;

  throw new ApiError("FORBIDDEN", "This endpoint can only be used from the Stickify site.");
}

function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  return (forwarded?.split(",")[0] ?? request.headers.get("x-real-ip") ?? "unknown").trim();
}

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
const MAX_TRACKED_CLIENTS = 5000;

/**
 * Fixed-window rate limit kept in instance memory.
 *
 * Serverless instances don't share memory, so this is a speed bump rather than
 * a hard quota: it stops a single client hammering a warm instance. For a real
 * quota add a Vercel Firewall rate-limit rule (see README).
 */
export function assertRateLimit(
  request: Request,
  scope: string,
  limit: number,
  windowMs = 60_000,
): void {
  const now = Date.now();
  const key = `${scope}:${clientKey(request)}`;

  if (buckets.size > MAX_TRACKED_CLIENTS) {
    for (const [bucketKey, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(bucketKey);
    }
    if (buckets.size > MAX_TRACKED_CLIENTS) buckets.clear();
  }

  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    throw new ApiError("RATE_LIMITED", "Too many requests. Give it a minute and try again.");
  }
}
