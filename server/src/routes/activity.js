import { Router } from 'express';
import { z } from 'zod';

import { ah, escapeRegex } from '../lib/http.js';
import { requirePermission, validate } from '../middleware/index.js';

const r = Router();

r.get(
  '/',
  requirePermission('activity.view'),
  validate({
    query: z.object({
      q: z.string().trim().max(80).optional().default(''),
      category: z.string().max(40).optional().default('All'),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(20),
    }),
  }),
  ah(async (req, res) => {
    const { q, category, page, limit } = req.q;
    const filter = {};
    if (category !== 'All') filter.category = category;
    if (q) {
      const rx = new RegExp(escapeRegex(q), 'i');
      filter.$or = [{ actorName: rx }, { action: rx }, { label: rx }, { ref: rx }, { detail: rx }];
    }
    const [items, total, categories] = await Promise.all([
      req.db.Activity.find(filter).sort({ at: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      req.db.Activity.countDocuments(filter),
      req.db.Activity.distinct('category'),
    ]);
    res.json({
      items: items.map((a) => ({ id: String(a._id), at: a.at, who: a.actorName, action: a.action, label: a.label, category: a.category, ref: a.ref || '', detail: a.detail || '' })),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      categories: ['All', ...categories.filter(Boolean).sort()],
    });
  }),
);

export default r;
