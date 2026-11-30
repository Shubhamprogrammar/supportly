import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { AiClient } from '../ai/ai-client.service.js';
import type { Store } from '../db/schema.js';
import { CurrentStore, StoreAccessGuard, StoreRole } from '../stores/store-access.guard.js';

const uuid = z.uuid();
const MAX_UPLOAD = 10 * 1024 * 1024;

/** The store's knowledge base (documents the AI answers from). Stored and indexed by the AI service. */
@Controller('stores/:storeId/knowledge')
@UseGuards(StoreAccessGuard)
export class KnowledgeController {
  constructor(private readonly ai: AiClient) {}

  @Get()
  @StoreRole('agent')
  list(@CurrentStore() store: Store) {
    return this.ai.listDocuments(store.id);
  }

  @Get(':id')
  @StoreRole('agent')
  get(@CurrentStore() store: Store, @Param('id', { schema: uuid }) id: string) {
    return this.ai.getDocument(store.id, id);
  }

  @Post('file')
  @StoreRole('admin')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD, files: 1 } }))
  upload(
    @CurrentStore() store: Store,
    @UploadedFile() file: { buffer: Buffer; originalname: string; mimetype: string; size: number } | undefined,
    @Body('title', { schema: z.string().trim().max(300).optional() }) title?: string,
  ) {
    if (!file) throw new BadRequestException('Attach a file in the "file" field.');
    return this.ai.uploadDocument(store.id, file, title || undefined);
  }

  @Post('url')
  @StoreRole('admin')
  addUrl(
    @CurrentStore() store: Store,
    @Body({ schema: z.object({ url: z.url().max(2000), title: z.string().trim().max(300).optional() }) }) body: { url: string; title?: string },
  ) {
    return this.ai.addUrl(store.id, body.url, body.title);
  }

  @Post('text')
  @StoreRole('admin')
  addText(
    @CurrentStore() store: Store,
    @Body({ schema: z.object({ title: z.string().trim().min(1).max(300), text: z.string().trim().min(1).max(400_000) }) }) body: { title: string; text: string },
  ) {
    return this.ai.addText(store.id, body.title, body.text);
  }

  @Post(':id/reindex')
  @StoreRole('admin')
  reindex(@CurrentStore() store: Store, @Param('id', { schema: uuid }) id: string) {
    return this.ai.reindex(store.id, id);
  }

  @Delete(':id')
  @StoreRole('admin')
  @HttpCode(204)
  async remove(@CurrentStore() store: Store, @Param('id', { schema: uuid }) id: string) {
    await this.ai.deleteDocument(store.id, id);
  }

  /** "What would the assistant find?" for the dashboard's test panel. */
  @Post('search')
  @StoreRole('agent')
  @HttpCode(200)
  search(
    @CurrentStore() store: Store,
    @Body({ schema: z.object({ query: z.string().trim().min(1).max(1000), limit: z.number().int().min(1).max(20).default(5) }) }) body: { query: string; limit: number },
  ) {
    return this.ai.searchKnowledge(store.id, body.query, body.limit);
  }
}
