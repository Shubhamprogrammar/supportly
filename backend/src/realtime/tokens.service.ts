import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { UnauthorizedError } from '../http/errors.js';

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
 * Signed tokens that aren't dashboard sessions (HS256 JWTs):
 * - widget tokens: a shopper's browser session with one store (30 days, kept in localStorage)
 * - inbox tokens: let a signed-in agent open the real-time socket for one store (2 hours)
 */
export function createTokensService() {
  const secret = config().WIDGET_JWT_SECRET;

  function widget(claims: WidgetClaims): string {
    return jwt.sign({ sid: claims.storeId, cid: claims.customerId, t: claims.test ? 1 : 0 }, secret, {
      audience: 'widget',
      expiresIn: '30d',
    });
  }

  function verifyWidget(token: string): WidgetClaims {
    try {
      const p = jwt.verify(token, secret, {
        audience: 'widget',
        algorithms: ['HS256'],
      }) as { sid: string; cid: string; t?: number };
      return { storeId: p.sid, customerId: p.cid, test: p.t === 1 };
    } catch {
      throw new UnauthorizedError('Your chat session has expired. Please reload the page.');
    }
  }

  function inbox(claims: InboxClaims): string {
    return jwt.sign({ uid: claims.userId, sid: claims.storeId }, secret, {
      audience: 'inbox',
      expiresIn: '2h',
    });
  }

  function verifyInbox(token: string): InboxClaims {
    try {
      const p = jwt.verify(token, secret, {
        audience: 'inbox',
        algorithms: ['HS256'],
      }) as { uid: string; sid: string };
      return { userId: p.uid, storeId: p.sid };
    } catch {
      throw new UnauthorizedError('Invalid realtime token.');
    }
  }
  return { widget, verifyWidget, inbox, verifyInbox };
}

export type TokensService = ReturnType<typeof createTokensService>;
