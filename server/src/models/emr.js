import mongoose from 'mongoose';
import { medLineSchema } from './medline.js';

const { Schema, model } = mongoose;
const opts = { timestamps: true, versionKey: false };
const clinicRef = () => ({ type: Schema.Types.ObjectId, ref: 'Clinic', required: true, index: true });

/**
 * A consultation (EMR encounter): vitals, notes, diagnosis and the prescription written in it.
 * One per appointment. Never hard-deleted.
 */
const encounterSchema = new Schema(
  {
    clinic: clinicRef(),
    patient: { type: Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
    doctor: { type: Schema.Types.ObjectId, ref: 'Doctor', required: true },
    appointment: { type: Schema.Types.ObjectId, ref: 'Appointment', required: true },
    date: { type: String, required: true }, // clinic-local YYYY-MM-DD
    vitals: {
      bpSys: { type: Number, min: 40, max: 300 },
      bpDia: { type: Number, min: 20, max: 200 },
      pulse: { type: Number, min: 20, max: 250 },
      tempC: { type: Number, min: 30, max: 45 },
      weightKg: { type: Number, min: 0.3, max: 400 },
      heightCm: { type: Number, min: 20, max: 260 },
      spo2: { type: Number, min: 40, max: 100 },
      sugarMgDl: { type: Number, min: 10, max: 1500 },
      sugarType: { type: String, enum: ['', 'Random', 'Fasting', '2 hr after meal'], default: '' },
    },
    complaint: { type: String, trim: true, maxlength: 2000 },
    history: { type: String, trim: true, maxlength: 4000 },
    examination: { type: String, trim: true, maxlength: 4000 },
    diagnoses: { type: [{ code: { type: String, trim: true, maxlength: 10 }, text: { type: String, trim: true, maxlength: 200 } }], default: [] },
    investigations: { type: [String], default: [] }, // tests advised (lab orders arrive in Phase 3)
    notes: { type: String, trim: true, maxlength: 4000 },
    rx: {
      number: String, // RX-1001, given when the consultation is signed
      items: { type: [medLineSchema], default: [] },
      advice: { type: String, trim: true, maxlength: 2000 },
      adviceUr: { type: String, trim: true, maxlength: 2000 },
    },
    followUpDate: String,
    status: { type: String, enum: ['draft', 'signed'], default: 'draft' },
    signedAt: Date,
    signedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    printedAt: Date,
  },
  opts,
);
encounterSchema.index({ clinic: 1, appointment: 1 }, { unique: true });
encounterSchema.index({ clinic: 1, patient: 1, date: -1 });
export const Encounter = model('Encounter', encounterSchema);

/** A doctor's saved prescription template (e.g. "Adult fever", "Diabetes follow-up"). */
const rxTemplateSchema = new Schema(
  {
    clinic: clinicRef(),
    doctor: { type: Schema.Types.ObjectId, ref: 'Doctor', required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    items: { type: [medLineSchema], default: [] },
    advice: { type: String, trim: true, maxlength: 2000 },
  },
  opts,
);
rxTemplateSchema.index({ clinic: 1, doctor: 1, name: 1 }, { unique: true });
export const RxTemplate = model('RxTemplate', rxTemplateSchema);

/** Uploaded patient documents (reports from other labs, referral letters, scans). Private. */
const patientDocSchema = new Schema(
  {
    clinic: clinicRef(),
    patient: { type: Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    kind: { type: String, enum: ['Report', 'Referral', 'Scan', 'Prescription', 'Other'], default: 'Other' },
    asset: { type: Schema.Types.ObjectId, ref: 'Asset', required: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    deletedAt: Date,
  },
  opts,
);
export const PatientDoc = model('PatientDoc', patientDocSchema);
