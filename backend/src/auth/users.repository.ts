import { ConflictException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import { type Database, isUniqueViolation } from '../db/database.js';
import { users } from '../db/schema.js';
import type { StaffUser } from './auth.types.js';

const publicColumns = {
  id: users.id,
  email: users.email,
  name: users.name,
  isPlatformAdmin: users.isPlatformAdmin,
};

/** The only place password hashes are read: everything else gets a StaffUser. */
@Injectable()
export class UsersRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async findById(id: string): Promise<StaffUser | null> {
    const [user] = await this.db.select(publicColumns).from(users).where(eq(users.id, id));
    return user ?? null;
  }

  async findByEmail(email: string): Promise<StaffUser | null> {
    const [user] = await this.db.select(publicColumns).from(users).where(eq(users.email, email.toLowerCase()));
    return user ?? null;
  }

  async findCredentials(email: string): Promise<{ user: StaffUser; passwordHash: string } | null> {
    const [row] = await this.db
      .select({ ...publicColumns, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.email, email.toLowerCase()));
    if (!row) return null;
    const { passwordHash, ...user } = row;
    return { user, passwordHash };
  }

  async create(email: string, name: string, passwordHash: string): Promise<StaffUser> {
    try {
      const [user] = await this.db
        .insert(users)
        .values({ email: email.toLowerCase(), name, passwordHash })
        .returning(publicColumns);
      return user;
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException('An account with this email already exists.');
      throw error;
    }
  }

  async updatePasswordHash(id: string, passwordHash: string) {
    await this.db.update(users).set({ passwordHash }).where(eq(users.id, id));
  }
}
