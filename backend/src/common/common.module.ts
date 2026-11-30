import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit.service.js';
import { MailService } from './mail.service.js';
import { RedisService } from './redis.service.js';

/** App-wide infrastructure (one Redis connection, one mail transport). */
@Global()
@Module({ providers: [RedisService, MailService, AuditService], exports: [RedisService, MailService, AuditService] })
export class CommonModule {}
