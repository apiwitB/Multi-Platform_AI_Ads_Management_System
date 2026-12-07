import { defineConfig } from 'drizzle-kit';

// Generate only; migrations are applied by `pnpm --filter @ads/db migrate` with DATABASE_URL set.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema.ts',
  out: './migrations',
  dbCredentials: { url: process.env.DATABASE_URL ?? '' },
});
