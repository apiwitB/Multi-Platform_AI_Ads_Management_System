import { defineConfig } from 'drizzle-kit';
import { loadEnvFile } from '@ads/config';

// Migrations use the workspace-root .env when DATABASE_URL is not supplied by the shell.
loadEnvFile();
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema.ts',
  out: './migrations',
  dbCredentials: { url: process.env.DATABASE_URL ?? '' },
});
