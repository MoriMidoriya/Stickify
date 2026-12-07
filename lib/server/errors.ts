import type { ApiFailure, ErrorCode } from "@/lib/shared/types";

const STATUS: Record<ErrorCode, number> = {
  INVALID_URL: 400,
  BAD_REQUEST: 400,
  BLOCKED_URL: 400,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  POST_UNAVAILABLE: 404,
  NO_MEDIA: 422,
  UNSUPPORTED_MEDIA: 415,
  TOO_LARGE: 413,
  RATE_LIMITED: 429,
  UPSTREAM_ERROR: 502,
  TIMEOUT: 504,
  NOT_CONFIGURED: 503,
};

/** An error that is safe to show to the user as-is. */
export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = STATUS[code];
  }
}

/** Convert anything thrown into a JSON error response. Unknown errors stay generic. */
export function errorResponse(error: unknown, extraHeaders?: Record<string, string>): Response {
  const apiError =
    error instanceof ApiError
      ? error
      : new ApiError("UPSTREAM_ERROR", "Something went wrong fetching that link. Please try again.");

  if (!(error instanceof ApiError)) {
    console.error("[stickify] unexpected error:", error);
  }

  const body: ApiFailure = {
    ok: false,
    error: { code: apiError.code, message: apiError.message },
  };
  return Response.json(body, {
    status: apiError.status,
    headers: { "Cache-Control": "no-store", ...extraHeaders },
  });
}
