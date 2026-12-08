import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { User, Clinic, CLINIC_ROLES } from '../models/index.js';
import { brandFor } from '../services/site.js';
import { ah, HttpError } from '../lib/http.js';
import { issueSession, clearSession, requireClinicAuth, validate } from '../middleware/index.js';
import { logActivity } from '../services/activity.js';

const r = Router();
// Real hash used when the email is unknown, so response time doesn't reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

// 10 attempts per 15 minutes per IP; successful sign-ins don't count.
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, skipSuccessfulRequests: true, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many attempts. Wait 15 minutes and try again.' } });

const loginBody = z.object({ email: z.string().trim().toLowerCase().email('Enter your email'), password: z.string().min(1, 'Enter your password').max(200) });

r.post(
  '/login',
  loginLimiter,
  validate({ body: loginBody }),
  ah(async (req, res) => {
    const { email, password } = req.body;
    const user = await User.findOne({ email }).select('+passwordHash');
    // Same message and similar timing whether the email exists or not.
    const ok = user ? await bcrypt.compare(password, user.passwordHash) : await bcrypt.compare(password, DUMMY_HASH);
    const fail = async (msg, clinic) => {
      await logActivity(req, { action: 'auth.failed', label: 'Failed sign-in', detail: email, actorName: email, clinic: clinic ?? (req.site ? req.site.clinic._id : null) });
      throw new HttpError(401, msg);
    };
    if (!user || !ok || !user.active) await fail('Email or password is not right');
    // This is the clinic login: the platform owner signs in on /super-admin/login instead.
    if (!user.clinic || !CLINIC_ROLES.includes(user.role)) await fail('Email or password is not right', null);
    const clinic = await Clinic.findById(user.clinic).lean();
    if (!clinic) await fail('Email or password is not right');
    if (req.site && String(req.site.clinic._id) !== String(clinic._id)) await fail('Email or password is not right', req.site.clinic._id);
    if (clinic.status !== 'active') {
      await logActivity(req, { action: 'auth.failed', label: 'Sign-in blocked: clinic suspended', detail: email, actorName: email, clinic: clinic._id });
      throw new HttpError(403, 'Your account is suspended. Please contact support.', { code: 'suspended' });
    }
    user.lastSignInAt = new Date();
    await user.save();
    issueSession(res, user, 'clinic');
    await logActivity({ ip: req.ip, user: { id: user._id, name: user.name } }, { action: 'auth.signin', label: 'Signed in', detail: req.get('user-agent')?.slice(0, 80), clinic: clinic._id });
    res.json({ ok: true });
  }),
);

r.post('/logout', (_req, res) => {
  clearSession(res, 'clinic');
  res.json({ ok: true });
});

/** Signed-in user, plus the clinic's branding and modules so the dashboard can theme itself. */
r.get('/me', requireClinicAuth, (req, res) => res.json({ user: req.user, brand: req.clinic ? brandFor(req.clinic, req.settings) : null }));

const pwBody = z
  .object({ current: z.string().min(1, 'Enter your current password'), next: z.string().min(10, 'Use at least 10 characters').max(200), repeat: z.string() })
  .refine((v) => v.next === v.repeat, { message: 'The new passwords do not match', path: ['repeat'] });

r.post(
  '/password',
  requireClinicAuth,
  validate({ body: pwBody }),
  ah(async (req, res) => {
    const user = await User.findById(req.user.id).select('+passwordHash');
    if (!(await bcrypt.compare(req.body.current, user.passwordHash))) throw new HttpError(400, 'Current password is not right', { field: 'current' });
    user.passwordHash = await bcrypt.hash(req.body.next, 12);
    user.mustChangePassword = false;
    user.passwordChangedAt = new Date();
    await user.save();
    issueSession(res, user, 'clinic'); // other sessions end; this one continues
    await logActivity(req, { action: 'staff.password', label: 'Changed password', detail: 'Own account' });
    res.json({ ok: true });
  }),
);

export default r;
