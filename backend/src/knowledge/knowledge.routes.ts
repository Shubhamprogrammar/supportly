import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { BadRequestError } from '../http/errors.js';
import { currentStore } from '../http/request.js';
import { body, handle, param, parse } from '../http/route.js';

const uuid = z.uuid();
const MAX_UPLOAD = 10 * 1024 * 1024;

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD, files: 1 } }).single('file');
const urlSchema = z.object({ url: z.url().max(2000), title: z.string().trim().max(300).optional() });
const textSchema = z.object({ title: z.string().trim().min(1).max(300), text: z.string().trim().min(1).max(400_000) });
const searchSchema = z.object({ query: z.string().trim().min(1).max(1000), limit: z.number().int().min(1).max(20).default(5) });

/** /stores/:storeId/knowledge: the documents the AI answers from. Stored and indexed by the AI service. */
export function knowledgeRouter(deps: Pick<AppContext, 'ai' | 'storeRole'>): Router {
  const { ai, storeRole } = deps;
  const router = Router({ mergeParams: true });

  router.get('/', storeRole('agent'), handle((req) => ai.listDocuments(currentStore(req).id)));

  router.post(
    '/file',
    storeRole('admin'),
    upload,
    handle((req) => {
      const store = currentStore(req);
      const file = req.file;
      const title = parse(z.string().trim().max(300).optional(), (req.body as { title?: unknown } | undefined)?.title);
      if (!file) throw new BadRequestError('Attach a file in the "file" field.');
      return ai.uploadDocument(store.id, file, title || undefined);
    }),
  );

  router.post(
    '/url',
    storeRole('admin'),
    handle((req) => {
      const input = body(req, urlSchema);
      return ai.addUrl(currentStore(req).id, input.url, input.title);
    }),
  );

  router.post(
    '/text',
    storeRole('admin'),
    handle((req) => {
      const input = body(req, textSchema);
      return ai.addText(currentStore(req).id, input.title, input.text);
    }),
  );

  /** "What would the assistant find?" for the dashboard's test panel. */
  router.post(
    '/search',
    storeRole('agent'),
    handle((req) => {
      const input = body(req, searchSchema);
      return ai.searchKnowledge(currentStore(req).id, input.query, input.limit);
    }, 200),
  );

  router.get('/:id', storeRole('agent'), handle((req) => ai.getDocument(currentStore(req).id, param(req, 'id', uuid))));

  router.post('/:id/reindex', storeRole('admin'), handle((req) => ai.reindex(currentStore(req).id, param(req, 'id', uuid))));

  router.delete(
    '/:id',
    storeRole('admin'),
    handle(async (req) => {
      await ai.deleteDocument(currentStore(req).id, param(req, 'id', uuid));
    }, 204),
  );

  return router;
}
