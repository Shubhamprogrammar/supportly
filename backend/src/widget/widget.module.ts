import { Module } from '@nestjs/common';
import { ConversationsModule } from '../conversations/conversations.module.js';
import { VoiceProxy } from './voice.proxy.js';
import { WidgetController } from './widget.controller.js';
import { WidgetService } from './widget.service.js';

@Module({
  imports: [ConversationsModule],
  controllers: [WidgetController],
  providers: [WidgetService, VoiceProxy],
  exports: [VoiceProxy],
})
export class WidgetModule {}
