import { Module } from '@nestjs/common';
import { ConversationsService } from './conversations.service.js';
import { InboxController } from './inbox.controller.js';
import { TicketsService } from './tickets.service.js';

@Module({
  controllers: [InboxController],
  providers: [ConversationsService, TicketsService],
  exports: [ConversationsService, TicketsService],
})
export class ConversationsModule {}
