/**
 * Starter lab menu with adult reference ranges commonly used in Pakistani labs.
 * Each clinic can load it in one click (Lab → Tests & prices) and then edit prices and ranges
 * to match its own analysers. Ranges are guidance, not a substitute for the lab's validated ranges.
 */
const n = (name, unit, refLow, refHigh, refText) => ({ name, unit, kind: 'number', refLow, refHigh, ...(refText ? { refText } : {}) });
const c = (name, choices, normalChoice) => ({ name, kind: 'choice', choices, normalChoice, refText: normalChoice });
const t = (name) => ({ name, kind: 'text' });

export const STANDARD_TESTS = [
  { code: 'CBC', name: 'Complete blood count', category: 'Haematology', sampleType: 'Blood', price: 1200, turnaroundHours: 6, parameters: [n('Haemoglobin', 'g/dL', 12, 17), n('Total leucocyte count', '×10⁹/L', 4, 11), n('Neutrophils', '%', 40, 75), n('Lymphocytes', '%', 20, 45), n('Platelets', '×10⁹/L', 150, 400), n('Haematocrit', '%', 36, 50), n('MCV', 'fL', 80, 100)] },
  { code: 'ESR', name: 'ESR', category: 'Haematology', sampleType: 'Blood', price: 400, turnaroundHours: 4, parameters: [n('ESR', 'mm/hr', 0, 20)] },
  { code: 'FBS', name: 'Fasting blood sugar', category: 'Chemistry', sampleType: 'Blood', price: 300, turnaroundHours: 2, parameters: [n('Glucose (fasting)', 'mg/dL', 70, 100)] },
  { code: 'RBS', name: 'Random blood sugar', category: 'Chemistry', sampleType: 'Blood', price: 300, turnaroundHours: 2, parameters: [n('Glucose (random)', 'mg/dL', 70, 140)] },
  { code: 'HBA1C', name: 'HbA1c', category: 'Chemistry', sampleType: 'Blood', price: 1800, turnaroundHours: 24, parameters: [n('HbA1c', '%', 4, 5.6, '4.0–5.6 (diabetes ≥ 6.5)')] },
  { code: 'LFT', name: 'Liver function tests', category: 'Chemistry', sampleType: 'Serum', price: 1500, turnaroundHours: 12, parameters: [n('Bilirubin (total)', 'mg/dL', 0.1, 1.2), n('ALT (SGPT)', 'U/L', 0, 40), n('AST (SGOT)', 'U/L', 0, 40), n('Alkaline phosphatase', 'U/L', 40, 129), n('Albumin', 'g/dL', 3.5, 5)] },
  { code: 'RFT', name: 'Renal function tests', category: 'Chemistry', sampleType: 'Serum', price: 1300, turnaroundHours: 12, parameters: [n('Urea', 'mg/dL', 15, 45), n('Creatinine', 'mg/dL', 0.6, 1.3), n('Sodium', 'mmol/L', 135, 145), n('Potassium', 'mmol/L', 3.5, 5.1)] },
  { code: 'LIPID', name: 'Lipid profile', category: 'Chemistry', sampleType: 'Serum', price: 1800, turnaroundHours: 12, parameters: [n('Total cholesterol', 'mg/dL', 0, 200), n('Triglycerides', 'mg/dL', 0, 150), n('HDL cholesterol', 'mg/dL', 40, 90), n('LDL cholesterol', 'mg/dL', 0, 130)] },
  { code: 'TSH', name: 'Thyroid stimulating hormone', category: 'Hormones', sampleType: 'Serum', price: 1600, turnaroundHours: 24, parameters: [n('TSH', 'mIU/L', 0.4, 4.0)] },
  { code: 'URE', name: 'Urine routine examination', category: 'Clinical pathology', sampleType: 'Urine', price: 500, turnaroundHours: 4, parameters: [c('Colour', ['Pale yellow', 'Yellow', 'Dark yellow', 'Red', 'Other'], 'Pale yellow'), c('Protein', ['Nil', 'Trace', '+', '++', '+++'], 'Nil'), c('Glucose', ['Nil', 'Trace', '+', '++', '+++'], 'Nil'), n('Pus cells', '/HPF', 0, 5), n('Red blood cells', '/HPF', 0, 2), t('Other findings')] },
  { code: 'NS1', name: 'Dengue NS1 antigen', category: 'Serology', sampleType: 'Serum', price: 2200, turnaroundHours: 6, parameters: [c('Dengue NS1', ['Negative', 'Positive'], 'Negative')] },
  { code: 'TYPHI', name: 'Typhidot (IgM / IgG)', category: 'Serology', sampleType: 'Serum', price: 1200, turnaroundHours: 6, parameters: [c('IgM', ['Negative', 'Positive'], 'Negative'), c('IgG', ['Negative', 'Positive'], 'Negative')] },
  { code: 'MP', name: 'Malaria parasite (slide)', category: 'Haematology', sampleType: 'Blood', price: 400, turnaroundHours: 4, parameters: [c('Malaria parasite', ['Not seen', 'P. vivax seen', 'P. falciparum seen'], 'Not seen')] },
  { code: 'HBSAG', name: 'Hepatitis B surface antigen', category: 'Serology', sampleType: 'Serum', price: 900, turnaroundHours: 6, parameters: [c('HBsAg', ['Non-reactive', 'Reactive'], 'Non-reactive')] },
  { code: 'HCV', name: 'Anti-HCV', category: 'Serology', sampleType: 'Serum', price: 900, turnaroundHours: 6, parameters: [c('Anti-HCV', ['Non-reactive', 'Reactive'], 'Non-reactive')] },
  { code: 'VITD', name: 'Vitamin D (25-OH)', category: 'Chemistry', sampleType: 'Serum', price: 3500, turnaroundHours: 48, parameters: [n('25-OH Vitamin D', 'ng/mL', 30, 100, '30–100 (deficient < 20)')] },
];
