// Defaults so unit tests can import modules that read the environment. Real values are never needed.
process.env.NODE_ENV ??= 'test';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/hms-unit-tests-not-used';
process.env.JWT_SECRET ??= 'unit-test-secret-0123456789abcdefghijkl';
