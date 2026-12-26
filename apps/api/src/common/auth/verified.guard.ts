import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RequestContextStore } from '../context/request-context.js';
import { Errors } from '../http/app-error.js';
import { ALLOW_UNVERIFIED, IS_PUBLIC } from './decorators.js';

/** SPEC: until the email code is confirmed, every endpoint except verify, resend and logout is 403. */
@Injectable()
export class VerifiedGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    if (this.reflector.getAllAndOverride<boolean>(ALLOW_UNVERIFIED, targets)) return true;
    if (!RequestContextStore.get()?.user?.emailVerified) throw Errors.emailNotVerified();
    return true;
  }
}
