# HMS database schema (all modules)

MongoDB with Mongoose. **Every clinic-level collection has `clinic` (ObjectId, required, indexed)**, and every query goes through the clinic-scoped data layer (`server/src/tenancy/scoped.js`). Medical records are never hard-deleted: they get `deletedAt` / `deletedBy` (soft delete), and every create, edit, delete and print is written to `activities`.

Status: ✅ built · 🟡 partly built · ⬜ planned (phase in brackets)

## Conventions
- `_id` ObjectId; `createdAt` and `updatedAt` on every collection (Mongoose timestamps).
- `clinic`: owner clinic, on every clinic-level collection.
- Money is stored in whole units of the clinic currency (PKR by default) as Numbers. Dates are `Date`; clinic-local calendar days are `'YYYY-MM-DD'` strings and times are `'HH:mm'`.
- Human numbers are per clinic and come from `counters` (`_id: "<clinicId>:<KEY>"`): MR-000123, BK-1001, INV-…, LAB-…, RX-…, PO-…, ADM-….
- Soft delete: `deletedAt`, `deletedBy`. Lists filter `deletedAt: {$exists: false}`.
- Unique indexes are compound with `clinic`, for example `{clinic, mrNumber}`.

## 1. Platform, auth and roles (Phase 1) ✅
| Collection | Key fields | Indexes |
|---|---|---|
| `clinics` ✅ | name, slug (subdomain), customDomain, status `active/suspended`, suspendReason, suspendedAt, createdBy | slug unique; customDomain unique when set |
| `clinicsettings` ✅ | clinic (1:1); profile{tagline, description, ownerName, ownerQualifications}; branding{logo, favicon, primary, secondary, accent, mode}; contact{whatsapp, phones[], email, address, mapUrl, social{}}; operations{hours[], holidays[], slotMinutes, bookingEnabled}; regional{currency PKR, timezone Asia/Karachi, language}; documents{header, footer, showLogo, signature, signatoryName}; website{seoTitle, seoDescription, bannerImage, bannerHeading, bannerText, showPrices}; **modules{…}** (set by the Super Admin); **rolePermissions{role: [perm]}** (set by the Clinic Admin) | clinic unique |
| `users` ✅ | clinic (empty only for the super admin), name, email (unique platform-wide), passwordHash (bcrypt, never returned), role `super_admin / clinic_admin / doctor / receptionist / lab_technician / pharmacist / nurse / accountant`, active, mustChangePassword, lastSignInAt, doctor (link to `doctors` for doctor accounts ✅) | email unique; {clinic, role} |
| `assets` ✅ | clinic, kind `logo/favicon/banner/doctor/signature/document/scan/radiology`, mime, size, data (or storage key), uploadedBy | clinic |
| `activities` ✅ | clinic (empty = platform event), actorId, actorName, action (e.g. `patient.edit`, `lab.verify`, `report.print`), label, category, ref, detail, ip, at | {clinic, at}; category |
| `counters` ✅ | `_id: "<clinicId>:<KEY>"`, seq | _id |

**Permissions** are `<module>.<view|create|edit|delete>` strings (`server/src/auth/permissions.js`). Clinic Admin has every permission. The other roles start from defaults, which each clinic can change. A module the Super Admin switches off removes its permissions.

## 2. Patients (Phase 2) ✅
| Collection | Key fields |
|---|---|
| `patients` ✅ | clinic, **mrNumber** (MR-000123, from the `<clinic>:MR` counter, unique per clinic), name, guardianName + guardianRelation (Father/Husband/Mother/Guardian), **cnic** (13 digits), gender, dob + dobEstimated (an age is stored as an estimated birth date), phone, altPhone, email, address, city, bloodGroup, emergencyContact{name, phone, relation}, photo (private asset), **allergies[]**, **conditions[]**, consentMessages, firstContact, notes (desk only), erasedAt, **deletedAt** (soft delete). Panel chosen per bill (Phase 4) |
| `patientdocs` ✅ | clinic, patient, title, kind (Report/Referral/Scan/Prescription/Other), asset (PDF or image, private), uploadedBy, deletedAt |

Indexes: {clinic, mrNumber} unique · {clinic, phone} · {clinic, cnic} · {clinic, name}. Duplicate rule: same CNIC, or same name on the same phone (family members may share a phone).
Patient photos and documents are **never** served by the public `/api/assets` route; they go through `/api/patients/:id/photo|documents` with the session and `patients.view`.

## 3. Appointments and OPD (Phase 2) ✅
| Collection | Key fields |
|---|---|
| `doctors` ✅ | clinic, name, title, department, qualifications, registrationNo (PMDC), photo, hours[], breaks[], slotMinutes, onlineBooking, **leaves[{from, to, reason}]**, **favouriteMeds[]**, active. Fees/share ⬜ (Phase 4) |
| `users.doctor` ✅ | a Doctor login is linked to one doctor profile: it sees only that doctor's queue and patients' consultations |
| `treatments` ✅ (services) | clinic, name, department, description, minutes, fee, video, active |
| `appointments` ✅ | clinic, ref BK-…, patient, doctor, treatment, date, time, **status** await / conf / **arrived (checked in)** / **consult (with doctor)** / done / noshow / cancel / rej, source, **walkIn**, **slotBooked** (false for walk-ins), **token** (per doctor per day, `<clinic>:T:<doctor>:<date>` counter), checkedInAt, startedAt, completedAt, reminderSentAt, fee, payment{…}, moveRequest, staffNotes[] |

Indexes: {clinic, ref} unique · {doctor, date, time} unique for active **slot** bookings (walk-ins excluded) · {clinic, date, doctor, token}. Leave was folded into `doctors.leaves` rather than a separate collection; the waiting-room screen reads the queue directly (no `queues` collection needed).

## 4. Consultation / EMR (Phase 2) ✅
| Collection | Key fields |
|---|---|
| `encounters` ✅ | clinic, patient, doctor, appointment (unique), date, vitals{bpSys, bpDia, pulse, tempC, weightKg, heightCm, spo2, sugarMgDl, sugarType} (BMI computed), complaint, history, examination, diagnoses[{code (ICD-10), text}], investigations[] (tests advised; lab orders in Phase 3), notes, **rx{number RX-…, items[], advice, adviceUr}**, followUpDate, status draft/signed, signedAt, signedBy, printedAt |
| prescription item ✅ | name, strength, form, dose, frequency, timing, durationDays, route, instructionsEn, **instructionsUr**, quantity |
| `rxtemplates` ✅ | clinic, doctor, name (unique per doctor), items[], advice |
| ICD-10 ✅ | bundled starter list (~125 codes common in Pakistani OPDs, `server/src/data/icd10.js`); swap for the full WHO list if needed |
| medicines ✅ | bundled starter list + every medicine this clinic has prescribed (`server/src/data/medicines.js`). Linked to pharmacy stock in Phase 5 |

The prescription lives inside the encounter (one per visit) instead of a separate collection; the pharmacy module will read it from there. A signed encounter cannot be changed.

## 5. Laboratory / LIS (Phase 3) ✅
| Collection | Key fields |
|---|---|
| `labtests` ✅ | clinic, code (unique per clinic), name, category, sampleType, price, turnaroundHours, parameters[{name, unit, kind number/text/choice, choices[], normalChoice, refLow, refHigh, refText}], active |
| `laborders` ✅ | clinic, ref LAB-…, patient, doctor, encounter, appointment, admission, priority routine/urgent, clinicalNotes, date, status ordered/collected/in_progress/resulted/verified/cancelled (computed from the tests), sampleId, collectedAt/By, **items[]** {test, code, name, sampleType, price, **parameters (snapshot at order time)**, results[{name, unit, value, flag ''/L/H/A, refText}], comment, status ordered/resulted/verified/cancelled, resultedAt/By, verifiedAt/By}, invoice, verifyToken (hidden; for the QR check), printedAt |

Indexes: {clinic, ref} unique · {clinic, status} · {clinic, patient}. A verified test is locked. The public check (`/api/public/verify/lab/:token`) returns initials, test names and dates only.
*Not built (left for later):* outside labs, referral-doctor commissions, age/sex-specific ranges.

## 6. Radiology (Phase 8, optional) ✅
| Collection | Key fields |
|---|---|
| `radiologyexams` ✅ | clinic, name, modality X-ray/Ultrasound/CT/MRI/ECG/Echo/Mammography/Other, price, active |
| `radiologyorders` ✅ | clinic, ref RAD-…, patient, doctor, admission, exam, name, modality, price, priority, clinicalNotes, status ordered/scheduled/done/reported/cancelled, scheduledFor, performedAt, findings, impression, images[] (private assets), reportedBy/At, verifyToken (hidden), invoice, date |

A signed report is locked; images are served only with a session and `radiology.view`.

## 7. Pharmacy and inventory (Phase 5) ✅
| Collection | Key fields |
|---|---|
| `items` ✅ | clinic, **store pharmacy/general**, name, generic, strength, form, category, unit, salePrice, reorderLevel, barcode, active |
| `batches` ✅ | clinic, item, batchNo, expiry, qty (on hand, never negative), received, costPrice, supplier, receipt |
| `suppliers` ✅ | clinic, name, phone, contact, address, active |
| `stockreceipts` ✅ | clinic, ref GRN-…, supplier, supplierInvoice, lines[{item, batchNo, expiry, qty, costPrice}], total, date |
| `stockmoves` ✅ | clinic, item, batch, qty (+ in / − out), kind receive/sale/dispense/return/adjust/issue/expired, ref, note, byName |
| `sales` ✅ | clinic, ref PH-…, patient or customerName, encounter (prescription filled), admission, items[{item, batch, batchNo, expiry, qty, unitPrice, amount, returned}], subtotal, discount, total, invoice, status completed/partly_returned/returned, date |

Stock is taken first-expiry-first with a conditional `$inc` (only if `qty >= n`), retried and rolled back on a race, so two counters can't oversell. One `items` collection serves both stores.

## 8. IPD / admissions (Phase 6) ✅
| Collection | Key fields |
|---|---|
| `wards` ✅ | clinic, name, kind General/Semi-private/Private/ICU/Nursery/Emergency, dailyRate, active |
| `beds` ✅ | clinic, ward, number (unique per ward), status available/occupied/cleaning/maintenance, admission |
| `admissions` ✅ | clinic, ref ADM-…, patient, doctor, bed, bedLabel, dailyRate, admittedAt, reason, diagnosis, status, transfers[], **vitals[]**, **notes[]** (doctor/nursing), **medOrders[]**, **mar[]** (given/held/refused with reason), **charges[]** (room, lab, radiology, pharmacy, procedure, OT…), discharge{at, byName, condition, diagnosis, summary, treatment, advice, medicines[], followUp}, invoice |

Notes, vitals and doses are kept inside the admission (bounded by the stay) instead of separate collections. Rooms were folded into wards. A bed is taken with a conditional update, so it can't be given twice.

## 9. OT and emergency (Phase 8, optional) ✅
| Collection | Key fields |
|---|---|
| `otbookings` ✅ | clinic, ref OT-…, patient, surgeon, anaesthetist, procedure, theatre, date, start, durationMin, anaesthesia, status scheduled/in_progress/done/cancelled, checklist{consent, fasting, siteMarked, bloodArranged, allergiesChecked}, notes, fee, admission |
| `ervisits` ✅ | clinic, ref ER-…, patient or unknownName, arrivedAt, triage 1–5, complaint, vitals{bpSys, bpDia, pulse, spo2, tempC, gcs}, notes[], doctor, status waiting/in_treatment/closed, disposition, closedAt, fee |

## 10. Billing and payments (Phase 4) ✅
| Collection | Key fields |
|---|---|
| `invoices` ✅ | clinic, ref INV-…, patient, panel, panelName, date, items[{kind consultation/lab/radiology/pharmacy/room/procedure/ot/emergency/other, refId, description, qty, unitPrice, amount}], subtotal, discount{amount, percent, reason, byName}, total, paid, refunded, balance, status unpaid/partial/paid/refunded/void, **payments[]** {kind payment/refund, amount, method, note, at, byName, session}, voidReason, admission |
| `deposits` ✅ | clinic, ref DEP-…, patient, admission, amount, remaining, method, session, refunded |
| `panels` ✅ | clinic, name, kind Insurance/Company/Welfare/Other, discountPercent, contact, active |
| `cashsessions` ✅ | clinic, user, openedAt, openingFloat, status open/closed, closedAt, expected{method: amount}, countedCash, difference, note |

Payments live inside the invoice (one document to update atomically). Totals are always recomputed by `recalc()` (`services/billing.js`). Phase 1 desk payments on appointments still work; reports count them once (bills linked to a visit replace them).

## 11. Accounts and HR (Phase 8, optional) ✅
| Collection | Key fields |
|---|---|
| `expenses` ✅ | clinic, date, category, description, amount, method, paidTo, byName, payroll (set for salaries booked by payroll; those can't be removed) |
| `employees` ✅ | clinic, name, designation, department, phone, cnic, joinDate, salary, allowances, user (optional login link), active |
| `attendances` ✅ | clinic, employee, date (unique per employee), status present/absent/leave/half, in, out |
| `payrolls` ✅ | clinic, month (unique), lines[{employee, name, designation, basic, allowances, absentDays, deductions, net}], total, status paid, paidAt |

*Not built:* doctor revenue shares.

## 12. Reports (Phase 7) ✅
Calculated from the collections above; nothing is stored. Overview, monthly report (CSV export), **department report** (money by department and method, lab, pharmacy, wards), and the accounts **profit & loss**.

## 13. Notifications (Phase 7) ✅
| Collection | Key fields |
|---|---|
| `notifications` ✅ | clinic, channel whatsapp/sms, to, patient, template (appointment_confirmed, appointment_reminder, lab_ready, radiology_ready, discharged, portal_otp), body (sign-in codes masked), status sent/failed/not_configured/skipped, error, ref |

Messages are sent straight to the gateway webhook (`NOTIFY_WEBHOOK_URL`) and logged; failed ones are resent from the log. Reminders are claimed with `appointments.reminderSentAt` before sending, so none is sent twice.

## 14. Patient portal (Phase 7, optional) ✅
| Collection | Key fields |
|---|---|
| `portalotps` ✅ | clinic, phone (international form), codeHash (bcrypt), expiresAt (10 min), attempts (max 5), used |

The portal session is a signed `hms_portal` cookie (12 hours) holding the clinic and phone; it is rejected on another clinic's address. Patients see only records registered on their number at that clinic, read-only.

## 15. System
- `messages` ✅ (website contact form) · `activities` ✅ (audit log) · `counters` ✅.
- Backups: a daily `mongodump` to off-site storage (deployment job; see README).
- Timezone, currency and language come from `clinicsettings.regional`.
