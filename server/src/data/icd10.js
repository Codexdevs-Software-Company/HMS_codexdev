/**
 * A starter list of ICD-10 codes common in Pakistani outpatient clinics, for diagnosis search.
 * Doctors can also type a free-text diagnosis. Swap in the full WHO list for hospitals that need it.
 */
export const ICD10 = [
  ['A01.0', 'Typhoid fever'], ['A09', 'Gastroenteritis and colitis of infectious origin'], ['A15.0', 'Tuberculosis of lung'], ['A90', 'Dengue fever'], ['A91', 'Dengue haemorrhagic fever'],
  ['B01.9', 'Chickenpox without complication'], ['B15.9', 'Hepatitis A'], ['B16.9', 'Acute hepatitis B'], ['B18.1', 'Chronic viral hepatitis B'], ['B18.2', 'Chronic viral hepatitis C'],
  ['B35.4', 'Tinea corporis (ringworm)'], ['B37.0', 'Oral candidiasis'], ['B50.9', 'Plasmodium falciparum malaria'], ['B51.9', 'Plasmodium vivax malaria'], ['B86', 'Scabies'],
  ['D50.9', 'Iron deficiency anaemia'], ['D64.9', 'Anaemia, unspecified'], ['E03.9', 'Hypothyroidism'], ['E05.9', 'Hyperthyroidism (thyrotoxicosis)'], ['E10.9', 'Type 1 diabetes mellitus'],
  ['E11.9', 'Type 2 diabetes mellitus without complications'], ['E11.65', 'Type 2 diabetes with hyperglycaemia'], ['E28.2', 'Polycystic ovarian syndrome'], ['E55.9', 'Vitamin D deficiency'], ['E66.9', 'Obesity'],
  ['E78.5', 'Hyperlipidaemia'], ['E86', 'Dehydration'], ['F32.9', 'Depressive episode'], ['F41.1', 'Generalised anxiety disorder'], ['F51.0', 'Insomnia (non-organic)'],
  ['G43.9', 'Migraine'], ['G44.2', 'Tension-type headache'], ['G47.3', 'Sleep apnoea'], ['G56.0', 'Carpal tunnel syndrome'], ['H10.9', 'Conjunctivitis'],
  ['H52.1', 'Myopia'], ['H66.9', 'Otitis media'], ['H61.2', 'Impacted cerumen (ear wax)'], ['I10', 'Essential (primary) hypertension'], ['I20.9', 'Angina pectoris'],
  ['I21.9', 'Acute myocardial infarction'], ['I25.1', 'Ischaemic heart disease'], ['I48', 'Atrial fibrillation'], ['I50.9', 'Heart failure'], ['I63.9', 'Cerebral infarction (stroke)'],
  ['I83.9', 'Varicose veins of lower limbs'], ['I84.9', 'Haemorrhoids'], ['J00', 'Common cold (acute nasopharyngitis)'], ['J01.9', 'Acute sinusitis'], ['J02.9', 'Acute pharyngitis (sore throat)'],
  ['J03.9', 'Acute tonsillitis'], ['J06.9', 'Upper respiratory tract infection'], ['J11.1', 'Influenza'], ['J18.9', 'Pneumonia'], ['J20.9', 'Acute bronchitis'],
  ['J30.4', 'Allergic rhinitis'], ['J44.9', 'Chronic obstructive pulmonary disease'], ['J45.9', 'Asthma'], ['K02.9', 'Dental caries'], ['K04.7', 'Periapical abscess (tooth abscess)'],
  ['K05.1', 'Chronic gingivitis'], ['K08.8', 'Toothache'], ['K21.9', 'Gastro-oesophageal reflux disease'], ['K25.9', 'Gastric ulcer'], ['K29.7', 'Gastritis'],
  ['K30', 'Dyspepsia'], ['K35.8', 'Acute appendicitis'], ['K40.9', 'Inguinal hernia'], ['K58.9', 'Irritable bowel syndrome'], ['K59.0', 'Constipation'],
  ['K76.0', 'Fatty liver (NAFLD)'], ['K80.2', 'Gallstones without cholecystitis'], ['L01.0', 'Impetigo'], ['L20.9', 'Atopic dermatitis (eczema)'], ['L23.9', 'Allergic contact dermatitis'],
  ['L30.9', 'Dermatitis'], ['L40.0', 'Psoriasis'], ['L50.9', 'Urticaria'], ['L70.0', 'Acne vulgaris'], ['L03.9', 'Cellulitis'],
  ['M10.9', 'Gout'], ['M17.9', 'Osteoarthritis of knee'], ['M25.5', 'Joint pain'], ['M54.2', 'Neck pain (cervicalgia)'], ['M54.5', 'Low back pain'],
  ['M06.9', 'Rheumatoid arthritis'], ['M75.0', 'Frozen shoulder'], ['M79.1', 'Myalgia'], ['M81.9', 'Osteoporosis'], ['N18.9', 'Chronic kidney disease'],
  ['N20.0', 'Kidney stone'], ['N39.0', 'Urinary tract infection'], ['N40', 'Benign prostatic hyperplasia'], ['N76.0', 'Acute vaginitis'], ['N92.6', 'Irregular menstruation'],
  ['N94.6', 'Dysmenorrhoea'], ['O21.0', 'Mild hyperemesis gravidarum'], ['O24.4', 'Gestational diabetes'], ['O80', 'Normal delivery'], ['R05', 'Cough'],
  ['R06.0', 'Shortness of breath'], ['R07.4', 'Chest pain'], ['R10.4', 'Abdominal pain'], ['R11', 'Nausea and vomiting'], ['R19.7', 'Diarrhoea'],
  ['R42', 'Dizziness'], ['R50.9', 'Fever'], ['R51', 'Headache'], ['R53', 'Fatigue (malaise)'], ['R63.4', 'Abnormal weight loss'],
  ['S00.9', 'Superficial head injury'], ['S61.9', 'Open wound of wrist and hand'], ['S93.4', 'Ankle sprain'], ['T14.9', 'Injury, unspecified'], ['T78.4', 'Allergy, unspecified'],
  ['Z00.0', 'General medical examination'], ['Z01.2', 'Dental examination'], ['Z23', 'Immunisation'], ['Z34.9', 'Normal pregnancy supervision'], ['Z71.3', 'Dietary counselling'],
].map(([code, text]) => ({ code, text }));
