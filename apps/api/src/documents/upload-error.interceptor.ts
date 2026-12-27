import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { catchError, type Observable, throwError } from 'rxjs';
import { AppError } from '../common/http/app-error.js';
import { fileTooBig } from './documents.service.js';

/** Turns multer's own errors (file too large, extra files) into the API's error shape. */
@Injectable()
export class UploadErrorInterceptor implements NestInterceptor {
  protected tooBig(): AppError {
    return fileTooBig();
  }

  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((e: unknown) => {
        const status = (e as { status?: number }).status;
        const message = (e as Error).message ?? '';
        if (status === 413 || /too large/i.test(message)) return throwError(() => this.tooBig());
        if (status === 400 && /unexpected field|too many/i.test(message))
          return throwError(
            () =>
              new AppError('VALIDATION', 400, 'Upload one file at a time.', {
                file: ['Upload one file at a time.'],
              }),
          );
        return throwError(() => e);
      }),
    );
  }
}

/** The same for logos, which have their own 1 MB limit. */
@Injectable()
export class LogoUploadErrorInterceptor extends UploadErrorInterceptor {
  protected override tooBig(): AppError {
    return new AppError('VALIDATION', 413, 'Logos can be up to 1 MB.', {
      file: ['Logos can be up to 1 MB.'],
    });
  }
}
