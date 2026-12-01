import { eq } from 'drizzle-orm';
import { type Database, isUniqueViolation } from '../db/database.js';
import { users } from '../db/schema.js';
import { ConflictError } from '../http/errors.js';
import type { StaffUser } from './auth.types.js';

const publicColumns = {
  id: users.id,
  email: users.email,
  name: users.name,
  isPlatformAdmin: users.isPlatformAdmin,
};

/** The only place password hashes are read: everything else gets a StaffUser. */
export function createUsersRepository(db: Database) {

  async function findById(id: string): Promise<StaffUser | null> {
    const [user] = await db.select(publicColumns).from(users).where(eq(users.id, id));
    return user ?? null;
  }

  async function findByEmail(email: string): Promise<StaffUser | null> {
    const [user] = await db.select(publicColumns).from(users).where(eq(users.email, email.toLowerCase()));
    return user ?? null;
  }

  async function findCredentials(email: string): Promise<{ user: StaffUser; passwordHash: string } | null> {
    const [row] = await db
      .select({ ...publicColumns, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.email, email.toLowerCase()));
    if (!row) return null;
    const { passwordHash, ...user } = row;
    return { user, passwordHash };
  }

  async function create(email: string, name: string, passwordHash: string): Promise<StaffUser> {
    try {
      const [user] = await db
        .insert(users)
        .values({ email: email.toLowerCase(), name, passwordHash })
        .returning(publicColumns);
      return user;
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictError('An account with this email already exists.');
      throw error;
    }
  }

  async function updatePasswordHash(id: string, passwordHash: string) {
    await db.update(users).set({ passwordHash }).where(eq(users.id, id));
  }
  return { findById, findByEmail, findCredentials, create, updatePasswordHash };
}

export type UsersRepository = ReturnType<typeof createUsersRepository>;
