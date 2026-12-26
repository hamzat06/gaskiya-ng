import {
  type CallHandler,
  type ExecutionContext,
  HttpException,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { catchError, type Observable, throwError } from 'rxjs';
import { InspectorService } from './inspector.service.js';

/**
 * Records server errors (5xx and anything that is not an HttpException). Expected 4xx responses
 * are visible on the request entry instead. Rethrows untouched, so Sentry still sees everything.
 */
@Injectable()
export class InspectorExceptionInterceptor implements NestInterceptor {
  constructor(private readonly inspector: InspectorService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((err: unknown) => {
        const status = err instanceof HttpException ? err.getStatus() : 500;
        if (status >= 500 && this.inspector.enabled) {
          const e = err instanceof Error ? err : new Error(String(err));
          this.inspector.record({
            type: 'EXCEPTION',
            summary: `${e.name}: ${e.message}`.slice(0, 300),
            status: String(status),
            content: {
              name: e.name,
              message: e.message.slice(0, 2000),
              stack: e.stack?.split('\n').slice(0, 30).join('\n') ?? null,
              handler: `${context.getClass().name}.${context.getHandler().name}`,
            },
          });
        }
        return throwError(() => err);
      }),
    );
  }
}
