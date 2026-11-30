import './env.js';
import 'reflect-metadata';
import { Logger, StandardSchemaValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import { AppModule } from './app.module.js';
import { HttpErrorFilter } from './common/http-error.filter.js';
import { config } from './config.js';
import { VoiceProxy } from './widget/voice.proxy.js';

async function bootstrap() {
  const settings = config(); // fail fast on bad configuration
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  app.set('trust proxy', 1); // behind the Next.js proxy or a load balancer: real client IPs
  app.useBodyParser('json', { limit: '6mb' }); // CSV imports and knowledge text; most bodies are tiny
  app.use((req: { header(n: string): string | undefined; id?: string }, res: { setHeader(n: string, v: string): void }, next: () => void) => {
    const incoming = req.header('x-request-id');
    const id = incoming && /^[\w.-]{1,128}$/.test(incoming) ? incoming : randomUUID();
    res.setHeader('X-Request-Id', id);
    next();
  });
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.useGlobalFilters(new HttpErrorFilter());
  app.useWebSocketAdapter(new IoAdapter(app));
  app.enableShutdownHooks();
  if (settings.NODE_ENV !== 'production') {
    // The dashboard goes through the Next.js proxy (same origin); this is for direct calls in development.
    app.enableCors({ origin: settings.WEB_ORIGIN, credentials: true });
  }
  await app.listen(settings.PORT);
  app.get(VoiceProxy).attach(app.getHttpServer());
  new Logger('Bootstrap').log(`API listening on http://localhost:${settings.PORT}`);
}

await bootstrap();
