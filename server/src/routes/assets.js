import { Router } from 'express';
import { z } from 'zod';
import { ah, notFound } from '../lib/http.js';
import { validate } from '../middleware/index.js';
import { readAsset } from '../services/storage.js';

/** Serves clinic images to the website and dashboard. Only branding and doctor photos are public; patient files go through /api/patients. */
const r = Router();
r.get(
  '/:id',
  validate({ params: z.object({ id: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id') }) }),
  ah(async (req, res) => {
    const a = await readAsset(req.params.id, { publicOnly: true }); // patient photos and documents are never public
    if (!a) throw notFound('Image not found');
    res.setHeader('Content-Type', a.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); // a new upload gets a new id
    res.send(a.bytes);
  }),
);
export default r;
