import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { ApiError, ErrorCode } from '@gaskiya/shared';
import { ThrottlerException } from '@nestjs/throttler';
import * as Sentry from '@sentry/nestjs';
import type { Response } from 'express';
import { AppError } from './app-error.js';

const BY_STATUS: Record<number, ErrorCode> = {
  400: 'VALIDATION',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  415: 'VALIDATION',
  429: 'RATE_LIMITED',
};

/**
 * Every error leaves the API in one shape: { error: { code, message, fields? } }.
 * Unexpected errors go to Sentry and return a plain 500 with no internals.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) return;

    let status = 500;
    let body: ApiError;

    if (exception instanceof AppError) {
      status = exception.getStatus();
      body = {
        error: {
          code: exception.code,
          message: exception.message,
          ...(exception.fields ? { fields: exception.fields } : {}),
        },
      };
    } else if (exception instanceof ThrottlerException) {
      status = 429;
      body = {
        error: { code: 'RATE_LIMITED', message: 'Too many attempts. Wait a minute and try again.' },
      };
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const code = BY_STATUS[status] ?? (status >= 500 ? 'INTERNAL' : 'FORBIDDEN');
      const message = status >= 500 ? 'Something went wrong.' : exception.message;
      body = { error: { code, message } };
    } else {
      Sentry.captureException(exception);
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
      body = { error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' } };
    }

    res.status(status).json(body);
  }
}
