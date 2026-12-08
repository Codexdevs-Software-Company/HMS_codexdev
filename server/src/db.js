import mongoose from 'mongoose';

// Query-injection defence: every route validates input with zod (strings/numbers only),
// so user input can never carry query operators like { $gt: '' } into a filter.
mongoose.set('strictQuery', true);

export async function connectDb(uri) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
  console.log(`MongoDB connected: ${mongoose.connection.name}`);
  return mongoose.connection;
}

export async function disconnectDb() {
  await mongoose.disconnect();
}
