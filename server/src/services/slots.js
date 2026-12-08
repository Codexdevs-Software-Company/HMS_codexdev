/**
 * Free-slot calculation from a doctor's weekly hours. Pure and unit-tested.
 * Times are clinic-local "HH:mm" strings; dates "yyyy-mm-dd".
 */
const toMin = (t) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};
const toHM = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** The leave entry covering a date, if the doctor is away that day. */
export const onLeave = (doctor, date) => (doctor.leaves || []).find((l) => l.from <= date && date <= l.to) || null;

/** All start times a doctor works on a date, skipping breaks. None on leave days. */
export function workingSlots(doctor, date) {
  if (onLeave(doctor, date)) return [];
  const day = new Date(`${date}T00:00:00`).getDay();
  const step = doctor.slotMinutes || 20;
  const breaks = (doctor.breaks || []).map((b) => [toMin(b.start), toMin(b.end)]);
  const out = [];
  for (const w of (doctor.hours || []).filter((h) => h.day === day)) {
    for (let m = toMin(w.start); m + step <= toMin(w.end); m += step) {
      if (!breaks.some(([s, e]) => m >= s && m < e)) out.push(toHM(m));
    }
  }
  return out;
}

/**
 * Free slots = working slots minus booked times. Past times today are removed when `now` is given.
 * @param {object} doctor
 * @param {string} date
 * @param {string[]} bookedTimes active bookings for that doctor and date
 * @param {Date} [now]
 */
export function freeSlots(doctor, date, bookedTimes, now) {
  const taken = new Set(bookedTimes);
  let slots = workingSlots(doctor, date).filter((t) => !taken.has(t));
  if (now) {
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    if (date < today) return [];
    if (date === today) {
      const cur = now.getHours() * 60 + now.getMinutes();
      slots = slots.filter((t) => toMin(t) > cur);
    }
  }
  return slots;
}

/** Human summary of weekly hours, e.g. "Mon–Fri · 10:00–18:00". */
export function hoursSummary(hours = []) {
  if (!hours.length) return 'No working hours set';
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const byWindow = new Map();
  for (const h of hours) {
    const k = `${h.start}–${h.end}`;
    byWindow.set(k, [...(byWindow.get(k) || []), h.day]);
  }
  return [...byWindow]
    .map(([win, days]) => {
      const sorted = [...new Set(days)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
      const runs = [];
      for (const d of sorted) {
        const last = runs[runs.length - 1];
        if (last && (last[1] + 1) % 7 === d) last[1] = d;
        else runs.push([d, d]);
      }
      return `${runs.map(([a, b]) => (a === b ? names[a] : `${names[a]}–${names[b]}`)).join(', ')} · ${win}`;
    })
    .join('; ');
}

/** True when the clinic has marked the date as a holiday (Settings → Operations). */
export const isHoliday = (settings, date) => Boolean(settings?.operations?.holidays?.some((h) => h.date === date));

/** Free slots for a request's clinic: none on holidays, past times removed using the clinic's own clock. */
export function clinicFreeSlots(req, doctor, date, bookedTimes) {
  if (isHoliday(req.settings, date)) return [];
  return freeSlots(doctor, date, bookedTimes, req.now);
}
