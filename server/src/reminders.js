/**
 *   npm run reminders   → sends tomorrow's appointment reminders for every active clinic.
 * Schedule it once a day (for example 6 pm with cron); running it twice sends nothing new.
 */
import { connectDb, disconnectDb } from './db.js';
import { Clinic } from './models/index.js';
import { attachClinic } from './middleware/index.js';
import { sendReminders } from './services/reminders.js';

await connectDb();
let total = 0;
for (const c of await Clinic.find({ status: 'active' }).lean()) {
  const req = {};
  await attachClinic(req, c._id); // sets the clinic's own date (req.today)
  const out = await sendReminders(req);
  total += out.sent || 0;
  console.log(`${c.name}: ${out.skipped ?? `${out.sent} of ${out.due} reminders for ${out.date}`}`);
}
console.log(`Done: ${total} reminders sent.`);
await disconnectDb();
