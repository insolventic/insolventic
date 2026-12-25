// Global test setup
process.env.JWT_SECRET = 'test-secret-key-for-unit-tests-only';
(process.env as Record<string, string>).NODE_ENV = 'test';
process.env.APP_URL = 'http://localhost:3000';
