/**
 * Permanently removes a clinic that the Super Admin has already deleted (closed) in the panel.
 * Medical records are destroyed, so only run this after the legal retention period.
 *
 *   npm run purge-clinic -- <clinicId> --confirm <previous-slug>
 */
import { config } from './config.js';
import { connectDb, disconnectDb } from './db.js';
import { Clinic, ClinicSettings, Counter } from './models/index.js';
import { TENANT_MODELS } from './tenancy/scoped.js';

const [id, flag, confirm] = process.argv.slice(2);
if (!/^[a-f\d]{24}$/i.test(id || '') || flag !== '--confirm') throw new Error('Usage: npm run purge-clinic -- <clinicId> --confirm <previous-slug>');
await connectDb(config.MONGODB_URI);
const c = await Clinic.findById(id).lean();
if (!c) throw new Error('No clinic with that id');
if (c.status !== 'deleted') throw new Error('Delete (close) the clinic in the Super Admin panel first');
if (confirm !== c.previousSlug) throw new Error(`Confirm with the clinic's old address: ${c.previousSlug}`);
const counts = await Promise.all(Object.entries(TENANT_MODELS).map(async ([n, M]) => [n, (await M.deleteMany({ clinic: c._id })).deletedCount]));
await ClinicSettings.deleteMany({ clinic: c._id });
await Counter.deleteMany({ _id: new RegExp(`^${c._id}:`) });
await Clinic.deleteOne({ _id: c._id });
console.log(`Purged ${c.name}:`, Object.fromEntries(counts));
await disconnectDb();
