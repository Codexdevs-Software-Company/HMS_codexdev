/**
 * Common medicines for quick prescribing (generic names, with a typical form and strength).
 * Doctors can type any medicine; names they prescribe are suggested next time too.
 */
export const MEDICINES = [
  ['Paracetamol', '500 mg', 'Tablet'], ['Paracetamol', '120 mg/5 ml', 'Syrup'], ['Ibuprofen', '400 mg', 'Tablet'], ['Ibuprofen', '100 mg/5 ml', 'Syrup'], ['Diclofenac sodium', '50 mg', 'Tablet'],
  ['Mefenamic acid', '250 mg', 'Capsule'], ['Naproxen', '500 mg', 'Tablet'], ['Tramadol', '50 mg', 'Capsule'], ['Amoxicillin', '500 mg', 'Capsule'], ['Amoxicillin', '250 mg/5 ml', 'Syrup'],
  ['Amoxicillin + Clavulanic acid', '625 mg', 'Tablet'], ['Amoxicillin + Clavulanic acid', '156 mg/5 ml', 'Syrup'], ['Azithromycin', '500 mg', 'Tablet'], ['Azithromycin', '200 mg/5 ml', 'Syrup'], ['Clarithromycin', '500 mg', 'Tablet'],
  ['Cefixime', '400 mg', 'Capsule'], ['Cefixime', '100 mg/5 ml', 'Syrup'], ['Ciprofloxacin', '500 mg', 'Tablet'], ['Levofloxacin', '500 mg', 'Tablet'], ['Metronidazole', '400 mg', 'Tablet'],
  ['Metronidazole', '200 mg/5 ml', 'Syrup'], ['Doxycycline', '100 mg', 'Capsule'], ['Nitrofurantoin', '100 mg', 'Capsule'], ['Fluconazole', '150 mg', 'Capsule'], ['Clotrimazole', '1%', 'Cream'],
  ['Omeprazole', '20 mg', 'Capsule'], ['Esomeprazole', '40 mg', 'Tablet'], ['Pantoprazole', '40 mg', 'Tablet'], ['Domperidone', '10 mg', 'Tablet'], ['Ondansetron', '4 mg', 'Tablet'],
  ['Antacid suspension', '10 ml', 'Syrup'], ['Oral rehydration salts', '1 sachet', 'Sachet'], ['Zinc sulphate', '20 mg/5 ml', 'Syrup'], ['Loperamide', '2 mg', 'Capsule'], ['Lactulose', '15 ml', 'Syrup'],
  ['Hyoscine butylbromide', '10 mg', 'Tablet'], ['Cetirizine', '10 mg', 'Tablet'], ['Loratadine', '10 mg', 'Tablet'], ['Fexofenadine', '120 mg', 'Tablet'], ['Chlorpheniramine', '4 mg', 'Tablet'],
  ['Montelukast', '10 mg', 'Tablet'], ['Salbutamol', '100 mcg', 'Inhaler'], ['Budesonide + Formoterol', '160/4.5 mcg', 'Inhaler'], ['Prednisolone', '5 mg', 'Tablet'], ['Dextromethorphan', '15 mg/5 ml', 'Syrup'],
  ['Ambroxol', '30 mg/5 ml', 'Syrup'], ['Metformin', '500 mg', 'Tablet'], ['Metformin', '1000 mg', 'Tablet'], ['Glimepiride', '2 mg', 'Tablet'], ['Sitagliptin', '50 mg', 'Tablet'],
  ['Empagliflozin', '10 mg', 'Tablet'], ['Insulin glargine', '100 IU/ml', 'Injection'], ['Amlodipine', '5 mg', 'Tablet'], ['Losartan', '50 mg', 'Tablet'], ['Valsartan', '80 mg', 'Tablet'],
  ['Bisoprolol', '5 mg', 'Tablet'], ['Atenolol', '50 mg', 'Tablet'], ['Hydrochlorothiazide', '25 mg', 'Tablet'], ['Atorvastatin', '20 mg', 'Tablet'], ['Rosuvastatin', '10 mg', 'Tablet'],
  ['Aspirin', '75 mg', 'Tablet'], ['Clopidogrel', '75 mg', 'Tablet'], ['Levothyroxine', '50 mcg', 'Tablet'], ['Ferrous sulphate', '200 mg', 'Tablet'], ['Folic acid', '5 mg', 'Tablet'],
  ['Calcium + Vitamin D3', '500 mg/400 IU', 'Tablet'], ['Vitamin D3', '200,000 IU', 'Injection'], ['Vitamin B complex', '1 tablet', 'Tablet'], ['Methylcobalamin', '500 mcg', 'Tablet'], ['Multivitamin', '1 tablet', 'Tablet'],
  ['Escitalopram', '10 mg', 'Tablet'], ['Sertraline', '50 mg', 'Tablet'], ['Alprazolam', '0.25 mg', 'Tablet'], ['Pregabalin', '75 mg', 'Capsule'], ['Gabapentin', '300 mg', 'Capsule'],
  ['Betamethasone', '0.1%', 'Cream'], ['Hydrocortisone', '1%', 'Cream'], ['Mupirocin', '2%', 'Ointment'], ['Permethrin', '5%', 'Cream'], ['Tretinoin', '0.025%', 'Cream'],
  ['Chlorhexidine mouthwash', '0.2%', 'Mouthwash'], ['Tobramycin eye drops', '0.3%', 'Eye drops'], ['Ciprofloxacin ear drops', '0.3%', 'Ear drops'], ['Artificial tears', '1 drop', 'Eye drops'], ['Xylometazoline nasal spray', '0.1%', 'Nasal spray'],
].map(([name, strength, form]) => ({ name, strength, form }));

/** Frequencies with their Urdu wording, used to fill instructions. */
export const FREQUENCIES = [
  { en: 'Once a day', ur: 'دن میں ایک بار', perDay: 1 },
  { en: 'Twice a day', ur: 'دن میں دو بار', perDay: 2 },
  { en: 'Three times a day', ur: 'دن میں تین بار', perDay: 3 },
  { en: 'Four times a day', ur: 'دن میں چار بار', perDay: 4 },
  { en: 'At bedtime', ur: 'سونے سے پہلے', perDay: 1 },
  { en: 'In the morning', ur: 'صبح', perDay: 1 },
  { en: 'Every 8 hours', ur: 'ہر 8 گھنٹے بعد', perDay: 3 },
  { en: 'Every 6 hours', ur: 'ہر 6 گھنٹے بعد', perDay: 4 },
  { en: 'When needed', ur: 'ضرورت کے وقت', perDay: 0 },
  { en: 'Once a week', ur: 'ہفتے میں ایک بار', perDay: 0 },
];
export const TIMINGS = [
  { en: 'After meals', ur: 'کھانے کے بعد' },
  { en: 'Before meals', ur: 'کھانے سے پہلے' },
  { en: 'With meals', ur: 'کھانے کے ساتھ' },
  { en: 'On an empty stomach', ur: 'خالی پیٹ' },
  { en: '', ur: '' },
];
