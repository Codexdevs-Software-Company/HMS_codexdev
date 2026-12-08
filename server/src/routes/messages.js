import { Router } from 'express';
import { z } from 'zod';

import { ah, notFound } from '../lib/http.js';
import { guardClinicId, requirePermission, validate } from '../middleware/index.js';

const r = Router();
// Ids from another clinic get 403 (and are logged); see middleware guardClinicId.
r.param('id', guardClinicId);
const toMsg = (m) => ({ id: String(m._id), name: m.name, phone: m.phone || '', email: m.email || '', subject: m.subject || '(no subject)', body: m.body, unread: m.unread, archived: m.archived, createdAt: m.createdAt });

r.get(
  '/',
  requirePermission('inbox.view'),
  validate({ query: z.object({ folder: z.enum(['inbox', 'archived']).default('inbox') }) }),
  ah(async (req, res) => {
    const list = await req.db.Message.find({ archived: req.q.folder === 'archived' }).sort({ createdAt: -1 }).limit(200).lean();
    res.json(list.map(toMsg));
  }),
);

r.patch(
  '/:id',
  requirePermission('inbox.edit'),
  validate({ params: z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) }), body: z.object({ unread: z.boolean().optional(), archived: z.boolean().optional() }) }),
  ah(async (req, res) => {
    const m = await req.db.Message.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!m) throw notFound('Message not found');
    res.json(toMsg(m));
  }),
);

export default r;
