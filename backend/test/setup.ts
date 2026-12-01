// Test configuration, set before any module reads it.
process.env.NODE_ENV = 'test';
process.env.WIDGET_JWT_SECRET ??= 'w'.repeat(40);
process.env.AI_SERVICE_KEY ??= 'a'.repeat(40);
process.env.INTERNAL_API_KEY ??= 'i'.repeat(40);
process.env.ENCRYPTION_KEY ??= 'e'.repeat(40);
process.env.RATE_LIMITS ??= 'off'; // test/api.spec.ts signs up many users; one test turns limits back on
