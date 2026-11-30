import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { safeEqual } from '../common/crypto.js';
import { config } from '../config.js';

/** Only the Python AI service may call /internal routes (X-Internal-Key = INTERNAL_API_KEY). */
@Injectable()
export class InternalKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const key = context.switchToHttp().getRequest<Request>().header('x-internal-key') ?? '';
    if (!key || !safeEqual(key, config().INTERNAL_API_KEY)) {
      throw new UnauthorizedException('Invalid internal key.');
    }
    return true;
  }
}
