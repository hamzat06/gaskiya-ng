import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@gaskiya/shared';
import { RequestContextStore } from '../context/request-context.js';
import { Errors } from '../http/app-error.js';
import { IS_PUBLIC, NO_FIRM, ROLES } from './decorators.js';

/**
 * Last guard in the chain. Reads the role the membership guard loaded from the database for this
 * request, so a role change applies on the very next request.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, targets);
    if (!roles?.length) return true;
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    if (this.reflector.getAllAndOverride<boolean>(NO_FIRM, targets)) return true;
    const role = RequestContextStore.get()?.membership?.role;
    if (!role || !roles.includes(role)) throw Errors.forbidden();
    return true;
  }
}
