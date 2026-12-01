import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';

/**
 * scrypt password hashes in the PHC-style format `$scrypt$ln=17,r=8,p=1$<salt>$<hash>`
 * (unpadded base64). Hashes stored by the earlier NestJS backend use the same format,
 * so existing accounts keep signing in.
 */
interface Params {
  logN: number;
  r: number;
  p: number;
}

const FORMAT = /^\$scrypt\$ln=(\d{1,2}),r=(\d{1,3}),p=(\d{1,3})\$([A-Za-z0-9+/]{16,})\$([A-Za-z0-9+/]{16,})$/;
const MAX_PASSWORD_BYTES = 4096;
const KEY_LENGTH = 32;
const SALT_LENGTH = 16;

const b64 = (buf: Buffer) => buf.toString('base64').replace(/=+$/, '');

function derive(input: Buffer, salt: Buffer, keyLength: number, { logN, r, p }: Params): Promise<Buffer> {
  const N = 2 ** logN;
  return new Promise((resolve, reject) =>
    scryptCallback(input, salt, keyLength, { N, r, p, maxmem: 256 * N * r + 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  );
}

/** NFKC-normalised UTF-8; null for an empty or over-long password. */
function encode(password: string): Buffer | null {
  if (typeof password !== 'string' || password.length > MAX_PASSWORD_BYTES) return null;
  const input = Buffer.from(password.normalize('NFKC'), 'utf8');
  return input.length === 0 || input.length > MAX_PASSWORD_BYTES ? null : input;
}

/** Bounds also cap what a tampered stored hash can make us compute. */
function isSane({ logN, r, p }: Params): boolean {
  return (
    [logN, r, p].every(Number.isInteger) &&
    logN >= 10 && logN <= 22 && r >= 1 && r <= 32 && p >= 1 && p <= 16 &&
    2 ** logN * r <= 2 ** 23 && 2 ** logN * r * p <= 2 ** 24
  );
}

function parseHash(encoded: string) {
  const match = FORMAT.exec(encoded);
  if (!match) return undefined;
  const params = { logN: Number(match[1]), r: Number(match[2]), p: Number(match[3]) };
  if (!isSane(params)) return undefined;
  const salt = Buffer.from(match[4], 'base64');
  const hash = Buffer.from(match[5], 'base64');
  if (hash.length < 16 || hash.length > 64 || salt.length > 64) return undefined;
  return { params, salt, hash };
}

/** `logN` 17 in production; tests pass a cheaper one. */
export function createPasswordHasher(params: Params = { logN: 17, r: 8, p: 1 }) {
  /** The hash checked for unknown emails (made on first use). */
  let dummy: Promise<string> | undefined;

  async function hash(password: string): Promise<string> {
    const input = encode(password);
    if (!input) throw new RangeError('password is empty or too long');
    const salt = randomBytes(SALT_LENGTH);
    const key = await derive(input, salt, KEY_LENGTH, params);
    const { logN, r, p } = params;
    return `$scrypt$ln=${logN},r=${r},p=${p}$${b64(salt)}$${b64(key)}`;
  }

  /**
   * Constant-time check. Pass `undefined` for an unknown email: a dummy hash is checked
   * instead, so the response time doesn't reveal which accounts exist.
   */
  async function verify(password: string, encoded: string | undefined): Promise<boolean> {
    const parsed = encoded ? parseHash(encoded) : undefined;
    if (!parsed) {
      dummy ??= hash('dummy password for timing equalisation').catch((error: unknown) => {
        dummy = undefined;
        throw error;
      });
      const decoy = parseHash(await dummy)!;
      const input = encode(password) ?? Buffer.from('x');
      await derive(input, decoy.salt, decoy.hash.length, decoy.params);
      return false;
    }
    const input = encode(password);
    if (!input) return false;
    const actual = await derive(input, parsed.salt, parsed.hash.length, parsed.params);
    return timingSafeEqual(actual, parsed.hash);
  }

  /** True when the stored hash uses other parameters than configured (rehash at sign-in). */
  function needsRehash(encoded: string): boolean {
    const parsed = parseHash(encoded);
    if (!parsed) return true;
    const { logN, r, p } = parsed.params;
    return (
      logN !== params.logN ||
      r !== params.r ||
      p !== params.p ||
      parsed.hash.length !== KEY_LENGTH ||
      parsed.salt.length < SALT_LENGTH
    );
  }

  return { hash, verify, needsRehash };
}

export type PasswordHasher = ReturnType<typeof createPasswordHasher>;

