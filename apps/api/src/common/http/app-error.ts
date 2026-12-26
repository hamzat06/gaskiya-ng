import { HttpException } from '@nestjs/common';
import type { ErrorCode } from '@gaskiya/shared';

/** The only way services report an expected failure. Rendered as the shared ApiError shape. */
export class AppError extends HttpException {
  constructor(
    readonly code: ErrorCode,
    status: number,
    message: string,
    readonly fields?: Record<string, string[]>,
  ) {
    super({ code, message, fields }, status);
  }
}

export const Errors = {
  validation: (fields: Record<string, string[]>) =>
    new AppError('VALIDATION', 400, 'Some fields need attention.', fields),
  unauthenticated: () => new AppError('UNAUTHENTICATED', 401, 'Please log in.'),
  emailNotVerified: () =>
    new AppError('EMAIL_NOT_VERIFIED', 403, 'Confirm your email address to continue.'),
  noFirmAccess: () => new AppError('NO_FIRM_ACCESS', 403, "You don't have access to this firm."),
  forbidden: () => new AppError('FORBIDDEN', 403, "You don't have permission to do that."),
  notFound: () => new AppError('NOT_FOUND', 404, 'Not found.'),
  conflict: (message: string) => new AppError('CONFLICT', 409, message),
  lastAdmin: (message = 'A firm needs at least one Admin. Make someone else an Admin first.') =>
    new AppError('LAST_ADMIN', 409, message),
};
