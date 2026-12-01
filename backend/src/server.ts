import './env.js'; // first: loads .env before anything reads the configuration
import { createServer } from 'node:http';
import { Server as SocketServer } from 'socket.io';
import { createApp } from './app.js';
import { config } from './config.js';
import { createContext } from './context.js';
import { createDatabase, runMigrations } from './db/database.js';
import { createLogger } from './http/logger.js';
import { socketCors } from './realtime/realtime.gateway.js';

const logger = createLogger('Server');

async function main() {
  const settings = config(); // fail fast on bad configuration
  const database = createDatabase(settings.DATABASE_URL);
  if (process.env.MIGRATE_ON_START !== 'false') await runMigrations(database.db);

  const ctx = createContext(database.db);
  const server = createServer(createApp(ctx));

  // Live updates: Socket.IO namespaces /inbox (agents) and /widget (shoppers).
  const io = new SocketServer(server, { cors: socketCors() });
  ctx.inbox.attach(io);
  ctx.widgetGateway.attach(io);
  // Voice: a raw WebSocket at /v1/widget/voice, relayed to the AI service.
  ctx.voice.attach(server);

  server.listen(settings.PORT, () => logger.log(`API listening on http://localhost:${settings.PORT}`));

  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.log(`${signal}: shutting down`);
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    void io.close(); // also closes the HTTP server
    server.close(() => {
      void Promise.allSettled([ctx.redis.close(), database.close()]).then(() => process.exit(0));
    });
    server.closeAllConnections?.();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((error: unknown) => {
  logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exit(1);
});
