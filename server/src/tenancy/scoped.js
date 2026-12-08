import mongoose from 'mongoose';
import { Doctor, Treatment, Patient, Appointment, Message, Activity, Asset, User, Encounter, RxTemplate, PatientDoc, MODULE_MODELS } from '../models/index.js';

/** Models whose every document belongs to one clinic. */
export const TENANT_MODELS = { Doctor, Treatment, Patient, Appointment, Message, Activity, Asset, User, Encounter, RxTemplate, PatientDoc, ...MODULE_MODELS };

/** Removes any attempt to move a document to another clinic. */
function stripClinic(update = {}) {
  const u = { ...update };
  delete u.clinic;
  for (const op of ['$set', '$setOnInsert', '$unset', '$inc', '$push']) {
    if (u[op]) {
      u[op] = { ...u[op] };
      delete u[op].clinic;
    }
  }
  return u;
}

/**
 * Wraps a model so every query, write, count and aggregate is limited to one clinic.
 * Routes receive these as req.db and never import tenant models directly, so a request
 * for another clinic's record simply finds nothing.
 */
export function scopeModel(M, clinicId) {
  if (!clinicId) throw new Error('scopeModel needs a clinic id');
  const clinic = String(clinicId);
  const where = (f = {}) => ({ ...f, clinic });
  const own = (doc) => ({ ...(doc?.toObject?.() ?? doc), clinic });
  return {
    modelName: M.modelName,
    find: (f, proj) => M.find(where(f), proj),
    findOne: (f, proj) => M.findOne(where(f), proj),
    findById: (id, proj) => M.findOne(where({ _id: id }), proj),
    countDocuments: (f) => M.countDocuments(where(f)),
    exists: (f) => M.exists(where(f)),
    distinct: (field, f) => M.distinct(field, where(f)),
    create: (docs) => (Array.isArray(docs) ? M.create(docs.map(own)) : M.create(own(docs))),
    insertMany: (docs) => M.insertMany(docs.map(own)),
    findByIdAndUpdate: (id, u, o) => M.findOneAndUpdate(where({ _id: id }), stripClinic(u), o),
    findOneAndUpdate: (f, u, o) => M.findOneAndUpdate(where(f), stripClinic(u), o),
    updateOne: (f, u, o) => M.updateOne(where(f), stripClinic(u), o),
    updateMany: (f, u, o) => M.updateMany(where(f), stripClinic(u), o),
    deleteOne: (f) => M.deleteOne(where(f)),
    deleteMany: (f) => M.deleteMany(where(f)),
    aggregate: (pipeline = []) => M.aggregate([{ $match: { clinic: new mongoose.Types.ObjectId(clinic) } }, ...pipeline]),
  };
}

/** All tenant models scoped to one clinic: { Doctor, Treatment, Patient, ... }. */
export function scopedDb(clinicId) {
  return { clinicId: String(clinicId), ...Object.fromEntries(Object.entries(TENANT_MODELS).map(([name, M]) => [name, scopeModel(M, clinicId)])) };
}
