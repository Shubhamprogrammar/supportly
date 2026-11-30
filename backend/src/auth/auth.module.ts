import { Global, Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { PostgresSessionStore } from './session.store.js';
import { SessionAuth } from './session-auth.provider.js';
import { UsersRepository } from './users.repository.js';

@Global()
@Module({
  controllers: [AuthController],
  providers: [UsersRepository, PostgresSessionStore, SessionAuth],
  exports: [UsersRepository],
})
export class AuthModule {}
