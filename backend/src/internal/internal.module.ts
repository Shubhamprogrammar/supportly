import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { ConversationsModule } from '../conversations/conversations.module.js';
import { InternalController } from './internal.controller.js';

@Module({ imports: [CatalogModule, ConversationsModule], controllers: [InternalController] })
export class InternalModule {}
