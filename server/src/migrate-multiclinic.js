/**
 * One-time migration from the single-clinic version of HMS.
 * Creates a clinic for the existing data and gives every record that clinic's id.
 *
 *   MIGRATE_CLINIC_NAME="City Care Clinic" MIGRATE_CLINIC_SLUG=citycare npm run migrate
 *
 * Safe to run twice: records that already have a clinic are left alone.
 * Back up the database first (mongodump).
 */
import mongoose from 'mongoose';
import { config } from './config.js';
import { connectDb, disconnectDb } from './db.js';
import { Clinic, ClinicSettings, Counter } from './models/index.js';
import { TENANT_MODELS } from './tenancy/scoped.js';
import { SLUG_RE } from './tenancy/resolve.js';

const name = process.env.MIGRATE_CLINIC_NAME || config.CLINIC_NAME;
const slug = (process.env.MIGRATE_CLINIC_SLUG || '').toLowerCase();
if (!SLUG_RE.test(slug)) throw new Error('Set MIGRATE_CLINIC_SLUG (3–40 lowercase letters, numbers or hyphens)');

await connectDb(config.MONGODB_URI);
const db = mongoose.connection.db;

const clinic = (await Clinic.findOne({ slug })) ?? (await Clinic.create({ name, slug }));
if (!(await ClinicSettings.exists({ clinic: clinic._id }))) await ClinicSettings.create({ clinic: clinic._id });
console.log(`Clinic: ${clinic.name} (${clinic.slug}) ${clinic._id}`);

// Old single-clinic indexes that would now clash between clinics.
for (const [coll, index] of [['appointments', 'ref_1']]) {
  try {
    await db.collection(coll).dropIndex(index);
    console.log(`Dropped index ${coll}.${index}`);
  } catch {
    /* already gone */
  }
}

for (const [name, M] of Object.entries(TENANT_MODELS)) {
  const filter = name === 'User' ? { clinic: { $exists: false }, role: { $nin: ['superadmin', 'super_admin'] } } : { clinic: { $exists: false } };
  const r = await M.collection.updateMany(filter, { $set: { clinic: clinic._id } });
  console.log(`${name}: ${r.modifiedCount} records moved to ${clinic.slug}`);
}

// Role names from earlier versions.
for (const [from, to] of [['superadmin', 'super_admin'], ['admin', 'clinic_admin'], ['staff', 'receptionist']]) {
  const r = await db.collection('users').updateMany({ role: from }, { $set: { role: to } });
  if (r.modifiedCount) console.log(`Role ${from} → ${to}: ${r.modifiedCount}`);
}

// Booking numbers continue where they were.
const old = await Counter.findById('BK').lean();
if (old) {
  await Counter.findOneAndUpdate({ _id: `${clinic._id}:BK` }, { $max: { seq: old.seq } }, { upsert: true });
  await Counter.deleteOne({ _id: 'BK' });
  console.log(`Booking counter moved (next ref BK-${1001 + old.seq})`);
}

await Promise.all(Object.values(TENANT_MODELS).map((M) => M.syncIndexes()));
console.log('Indexes synced. Done. Now create the super admin: npm run seed -- --admin');
await disconnectDb();
