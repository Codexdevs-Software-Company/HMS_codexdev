import mongoose from 'mongoose';

// Query-injection defence: every route validates input with zod (strings/numbers only),
// so user input can never carry query operators like { $gt: '' } into a filter.
mongoose.set('strictQuery', true);

/** The database name in a MongoDB URI, or '' when the URI has none (…mongodb.net/ or …mongodb.net/?x). */
export const dbNameIn = (uri) => (String(uri).match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/) || [])[1] || '';

export async function connectDb(uri) {
  // Without a database name MongoDB would use "test", which may hold another app's data:
  // use MONGODB_DB, or "hms", instead.
  const opts = { serverSelectionTimeoutMS: 8000, ...(dbNameIn(uri) ? {} : { dbName: process.env.MONGODB_DB || 'hms' }) };
  await mongoose.connect(uri, opts);
  console.log(`MongoDB connected: ${mongoose.connection.name}`);
  return mongoose.connection;
}

export async function disconnectDb() {
  await mongoose.disconnect();
}
