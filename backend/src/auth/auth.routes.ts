import { Router } from 'express';
import { z } from 'zod';
import { UnauthorizedError } from '../http/errors.js';
import { limit } from '../http/rate-limit.js';
import { currentUser } from '../http/request.js';
import { body, handle } from '../http/route.js';
import { requireUser } from './auth.middleware.js';
import type { PasswordHasher } from './password.js';
import type { SessionService } from './sessions.js';
import type { UsersRepository } from './users.repository.js';

const email = z.email().max(320).transform((v) => v.toLowerCase());
const registerSchema = z.object({
  email,
  name: z.string().trim().min(1).max(100),
  password: z.string().min(8).max(200),
});
const signInSchema = z.object({ email, password: z.string().min(1).max(200) });

/** /auth: sign-up, sign-in, sign-out and the current user. */
export function authRouter(deps: { users: UsersRepository; hasher: PasswordHasher; sessions: SessionService }): Router {
  const { users, hasher, sessions } = deps;
  const router = Router();

  router.post(
    '/register',
    limit(10),
    handle(async (req, res) => {
      const input = body(req, registerSchema);
      const user = await users.create(input.email, input.name, await hasher.hash(input.password));
      await sessions.signIn(req, res, user.id);
      return { user };
    }),
  );

  router.post(
    '/sign-in',
    limit(10),
    handle(async (req, res) => {
      const input = body(req, signInSchema);
      const found = await users.findCredentials(input.email);
      // Always check a hash (a dummy one for unknown emails): timing doesn't reveal accounts.
      const valid = await hasher.verify(input.password, found?.passwordHash);
      if (!valid || !found) throw new UnauthorizedError('Invalid email or password.');
      if (hasher.needsRehash(found.passwordHash)) {
        await users.updatePasswordHash(found.user.id, await hasher.hash(input.password));
      }
      await sessions.signIn(req, res, found.user.id);
      return { user: found.user };
    }, 200),
  );

  router.post(
    '/sign-out',
    requireUser,
    handle(async (req, res) => {
      await sessions.signOut(req, res);
    }, 204),
  );

  router.get('/me', requireUser, handle((req) => ({ user: currentUser(req) })));

  return router;
}
