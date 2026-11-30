import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { config } from '../config.js';

export interface WidgetClaims {
  storeId: string;
  customerId: string;
  /** A dashboard test chat (doesn't count towards the plan, excluded from analytics). */
  test?: boolean;
}

export interface InboxClaims {
  userId: string;
  storeId: string;
}

/**
 * Signed tokens that aren't dashboard sessions:
 * - widget tokens: a shopper's browser session with one store (30 days, kept in localStorage)
 * - inbox tokens: let a signed-in agent open the real-time socket for one store (2 hours)
 */
@Injectable()
export class TokensService {
  private readonly jwt = new JwtService({ secret: config().WIDGET_JWT_SECRET });

  widget(claims: WidgetClaims): string {
    return this.jwt.sign({ sid: claims.storeId, cid: claims.customerId, t: claims.test ? 1 : 0 }, { audience: 'widget', expiresIn: '30d' });
  }

  verifyWidget(token: string): WidgetClaims {
    try {
      const p = this.jwt.verify<{ sid: string; cid: string; t?: number }>(token, { audience: 'widget' });
      return { storeId: p.sid, customerId: p.cid, test: p.t === 1 };
    } catch {
      throw new UnauthorizedException('Your chat session has expired. Please reload the page.');
    }
  }

  inbox(claims: InboxClaims): string {
    return this.jwt.sign({ uid: claims.userId, sid: claims.storeId }, { audience: 'inbox', expiresIn: '2h' });
  }

  verifyInbox(token: string): InboxClaims {
    try {
      const p = this.jwt.verify<{ uid: string; sid: string }>(token, { audience: 'inbox' });
      return { userId: p.uid, storeId: p.sid };
    } catch {
      throw new UnauthorizedException('Invalid realtime token.');
    }
  }
}
