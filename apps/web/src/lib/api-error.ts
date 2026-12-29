import type { ErrorCode } from '@gaskiya/shared';

/**
 * An error response from the API. In its own file, with type-only imports, so the root providers
 * (on every page, the public site included) don't download the shared schemas.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly fields?: Record<string, string[]>,
  ) {
    super(message);
  }
}
