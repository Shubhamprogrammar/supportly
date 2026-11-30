import { Body, Controller, Get, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { CurrentUser, PasswordHasher, Public, SignInService } from '@nestjs/authentication';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import type { StaffUser } from './auth.types.js';
import { UsersRepository } from './users.repository.js';

const email = z.email().max(320).transform((v) => v.toLowerCase());
const registerSchema = z.object({
  email,
  name: z.string().trim().min(1).max(100),
  password: z.string().min(8).max(200),
});
const signInSchema = z.object({ email, password: z.string().min(1).max(200) });

@Controller('auth')
export class AuthController {
  constructor(
    private readonly users: UsersRepository,
    private readonly hasher: PasswordHasher,
    private readonly signInService: SignInService,
  ) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('register')
  async register(@Body({ schema: registerSchema }) body: z.infer<typeof registerSchema>) {
    const user = await this.users.create(body.email, body.name, await this.hasher.hash(body.password));
    await this.signInService.signIn(user.id, { method: 'password' });
    return { user };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('sign-in')
  @HttpCode(200)
  async signIn(@Body({ schema: signInSchema }) body: z.infer<typeof signInSchema>) {
    const found = await this.users.findCredentials(body.email);
    // Always check a hash (a dummy one for unknown emails): timing doesn't reveal accounts.
    const valid = await this.hasher.verify(body.password, found?.passwordHash);
    if (!valid || !found) throw new UnauthorizedException('Invalid email or password.');
    if (this.hasher.needsRehash(found.passwordHash)) {
      await this.users.updatePasswordHash(found.user.id, await this.hasher.hash(body.password));
    }
    await this.signInService.signIn(found.user.id, { method: 'password' });
    return { user: found.user };
  }

  @Post('sign-out')
  @HttpCode(204)
  async signOut() {
    await this.signInService.signOut();
  }

  @Get('me')
  me(@CurrentUser() user: StaffUser) {
    return { user };
  }
}
