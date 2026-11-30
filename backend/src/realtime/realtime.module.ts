import { Global, Module } from '@nestjs/common';
import { InboxGateway, WidgetGateway } from './realtime.gateway.js';
import { TokensService } from './tokens.service.js';

@Global()
@Module({ providers: [TokensService, InboxGateway, WidgetGateway], exports: [TokensService, InboxGateway, WidgetGateway] })
export class RealtimeModule {}
