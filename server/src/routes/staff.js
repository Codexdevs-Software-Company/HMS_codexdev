import { Router } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { User, CLINIC_ROLES } from '../models/index.js';
import { badRequest, ah, notFound, conflict, HttpError } from '../lib/http.js';
import { ClinicSettings } from '../models/index.js';
import { ROLE_LABELS, MODULES, ACTIONS, DEFAULT_ROLE_PERMISSIONS, ALL_PERMISSIONS, permissionsFor } from '../auth/permissions.js';
import { invalidateClinic } from '../tenancy/resolve.js';
import { guardClinicId } from '../middleware/index.js';
import { requirePermission, validate } from '../middleware/index.js';
import { logActivity } from '../services/activity.js';

const r = Router();
r.param('id', guardClinicId);
const forbidden = (msg) => new HttpError(403, msg, { code: 'permission' });
const id = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id') });
const toStaff = (u) => ({ id: String(u._id), name: u.name, email: u.email, role: u.role, roleLabel: ROLE_LABELS[u.role], active: u.active, lastSignInAt: u.lastSignInAt ?? null, doctorId: u.doctor ? String(u.doctor) : null });
const doctorRef = z.union([z.literal(''), z.null(), z.string().regex(/^[a-f\d]{24}$/i, 'Choose a doctor profile')]).optional();

/** A doctor login is linked to one doctor profile, so it sees that doctor's queue and patients. */
async function checkDoctorLink(req, role, doctorId, selfId) {
  if (role !== 'doctor' || !doctorId) return undefined;
  if (!(await req.db.Doctor.exists({ _id: doctorId }))) throw badRequest('Choose a doctor profile from this clinic');
  const taken = await req.db.User.findOne({ doctor: doctorId, ...(selfId ? { _id: { $ne: selfId } } : {}) }).lean();
  if (taken) throw conflict(`${taken.name} is already linked to that doctor profile`);
  return doctorId;
}
/** Readable temporary password, shown once to the admin. */
const tempPassword = () => crypto.randomBytes(9).toString('base64url');

r.get(
  '/',
  requirePermission('staff.view'),
  ah(async (req, res) => res.json((await req.db.User.find().sort({ active: -1, name: 1 }).lean()).map(toStaff))),
);

r.post(
  '/',
  requirePermission('staff.create'),
  validate({ body: z.object({ name: z.string().trim().min(2, 'Enter the full name').max(80), email: z.string().trim().toLowerCase().email('Check the email'), role: z.enum(CLINIC_ROLES).default('receptionist'), doctorId: doctorRef }) }),
  ah(async (req, res) => {
    if (req.body.role === 'clinic_admin' && req.user.role !== 'clinic_admin') throw forbidden('Only a clinic admin can add another clinic admin');
    // Emails are unique across the whole platform (one sign-in per person).
    if (await User.exists({ email: req.body.email })) throw conflict('Someone already uses this email');
    const password = tempPassword();
    const { doctorId, ...rest } = req.body;
    const doctor = await checkDoctorLink(req, rest.role, doctorId);
    const u = await req.db.User.create({ ...rest, doctor, passwordHash: await bcrypt.hash(password, 12), mustChangePassword: true });
    await logActivity(req, { action: 'staff.add', label: 'Added staff', detail: `${u.name} · ${u.role}` });
    res.status(201).json({ staff: toStaff(u), temporaryPassword: password });
  }),
);

r.patch(
  '/:id',
  requirePermission('staff.edit'),
  validate({ params: id, body: z.object({ role: z.enum(CLINIC_ROLES).optional(), active: z.boolean().optional(), doctorId: doctorRef }) }),
  ah(async (req, res) => {
    if (req.params.id === req.user.id) throw conflict('You cannot change your own role or access');
    const u = await req.db.User.findById(req.params.id);
    if (!u) throw notFound('Staff member not found');
    if ((u.role === 'clinic_admin' || req.body.role === 'clinic_admin') && req.user.role !== 'clinic_admin') throw forbidden('Only a clinic admin can change a clinic admin');
    if (u.role === 'clinic_admin' && ((req.body.role && req.body.role !== 'clinic_admin') || req.body.active === false)) {
      const admins = await req.db.User.countDocuments({ role: 'clinic_admin', active: true });
      if (admins <= 1) throw conflict('Keep at least one active admin');
    }
    const { doctorId, ...rest } = req.body;
    Object.assign(u, rest);
    if (u.role !== 'doctor') u.doctor = undefined;
    else if (doctorId !== undefined) u.doctor = (await checkDoctorLink(req, 'doctor', doctorId, u._id)) ?? undefined;
    await u.save();
    await logActivity(req, { action: 'staff.change', label: 'Changed staff account', detail: `${u.name} · ${u.role}${u.active ? '' : ' · access removed'}` });
    res.json(toStaff(u));
  }),
);

r.post(
  '/:id/reset-password',
  requirePermission('staff.edit'),
  validate({ params: id }),
  ah(async (req, res) => {
    const u = await req.db.User.findById(req.params.id);
    if (!u) throw notFound('Staff member not found');
    const password = tempPassword();
    u.passwordHash = await bcrypt.hash(password, 12);
    u.mustChangePassword = true;
    u.passwordChangedAt = new Date(); // signs out their open sessions
    await u.save();
    await logActivity(req, { action: 'staff.reset', label: 'Reset password', detail: u.name });
    res.json({ temporaryPassword: password });
  }),
);

/* ---------- roles & permissions (per clinic) ---------- */
r.get(
  '/roles',
  requirePermission('staff.view'),
  ah(async (req, res) => {
    const modules = Object.entries(MODULES)
      .filter(([k, m]) => !m.toggle || req.settings.modules[k] !== false)
      .map(([key, m]) => ({ key, label: m.label, phase: m.phase }));
    res.json({
      actions: ACTIONS,
      modules,
      roles: CLINIC_ROLES.map((role) => ({
        key: role,
        label: ROLE_LABELS[role],
        editable: role !== 'clinic_admin',
        customised: Array.isArray(req.settings.rolePermissions?.[role]),
        permissions: permissionsFor(role, req.settings),
      })),
    });
  }),
);

r.put(
  '/roles/:role',
  requirePermission('staff.edit'),
  validate({ params: z.object({ role: z.enum(CLINIC_ROLES) }), body: z.object({ permissions: z.array(z.string()).max(ALL_PERMISSIONS.length).nullable() }) }),
  ah(async (req, res) => {
    if (req.user.role !== 'clinic_admin') throw forbidden('Only a clinic admin can change role permissions');
    if (req.params.role === 'clinic_admin') throw forbidden('Clinic admins always have full access to their clinic');
    const bad = (req.body.permissions ?? []).filter((x) => !ALL_PERMISSIONS.includes(x));
    if (bad.length) throw new HttpError(400, `Unknown permission: ${bad[0]}`);
    // null = back to the default list for this role
    const value = req.body.permissions ? [...new Set(req.body.permissions)] : null;
    await ClinicSettings.findOneAndUpdate({ clinic: req.clinicId }, value ? { $set: { [`rolePermissions.${req.params.role}`]: value } } : { $unset: { [`rolePermissions.${req.params.role}`]: 1 } }, { upsert: true });
    invalidateClinic(req.clinicId);
    await logActivity(req, { action: 'staff.roles', label: value ? 'Changed role permissions' : 'Reset role permissions', detail: `${ROLE_LABELS[req.params.role]} · ${(value ?? DEFAULT_ROLE_PERMISSIONS[req.params.role]).length} permissions` });
    res.json({ ok: true });
  }),
);

export default r;
