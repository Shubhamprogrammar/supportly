// Imported first by main.ts: loads .env (if present) before any module reads config.
import { existsSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');
