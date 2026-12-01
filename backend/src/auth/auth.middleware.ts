import type { RequestHandler } from 'express';
import { UnauthorizedError } from '../http/errors.js';
import type { SessionService } from './sessions.js';
import type { UsersRepository } from './users.repository.js';

/**
 * Loads the dashboard user from the session cookie, if there is one. Runs on every
 * request; routes that need a user add `requireUser` after it.
 */
export function authenticate(sessions: SessionService, users: UsersRepository): RequestHandler {
  return async (req, _res, next) => {
    try {
      const session = await sessions.validate(req);
      if (session) {
        const user = await users.findById(session.userId);
        if (user) {
          req.user = user;
          req.session = session;
        } else {
          await sessions.discard(session.id); // the user was deleted
        }
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

/** 401 unless `authenticate` found a signed-in user. */
export const requireUser: RequestHandler = (req, _res, next) => {
  next(req.user ? undefined : new UnauthorizedError());
};
