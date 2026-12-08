import mongoose from 'mongoose';

const { Schema } = mongoose;

/** One medicine line on a prescription (also used for favourites and templates). */
export const medLineSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    strength: { type: String, trim: true, maxlength: 40 },
    form: { type: String, trim: true, maxlength: 30 }, // Tablet, Capsule, Syrup, Injection…
    dose: { type: String, trim: true, maxlength: 40 }, // e.g. 1 tablet, 5 ml
    frequency: { type: String, trim: true, maxlength: 60 }, // e.g. Twice a day
    timing: { type: String, trim: true, maxlength: 40 }, // e.g. After meals
    durationDays: { type: Number, min: 0, max: 365 },
    route: { type: String, trim: true, maxlength: 30 },
    instructionsEn: { type: String, trim: true, maxlength: 300 },
    instructionsUr: { type: String, trim: true, maxlength: 300 },
    quantity: { type: String, trim: true, maxlength: 30 },
  },
  { _id: false },
);
