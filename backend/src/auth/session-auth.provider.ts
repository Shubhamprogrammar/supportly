import { Injectable } from '@nestjs/common';
import { AuthenticationRegistry, type SessionRecord, SessionCookieProvider } from '@nestjs/authentication';
import type { StaffUser } from './auth.types.js';
import { UsersRepository } from './users.repository.js';

/** Dashboard users sign in with a session cookie; the user is reloaded on every request. */
@Injectable()
export class SessionAuth extends SessionCookieProvider<StaffUser> {
  constructor(private readonly users: UsersRepository, registry: AuthenticationRegistry) {
    super();
    registry.registerProvider(this);
  }

  protected validate(session: SessionRecord) {
    return this.users.findById(session.userId);
  }
}
