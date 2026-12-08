import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NextConfig } from 'next';

const workspaceEnv = resolve(process.cwd(), '../../.env');
if (existsSync(workspaceEnv)) process.loadEnvFile(workspaceEnv);

const apiBase = (process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000').replace(/\/+$/, '');
const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_APP_MODE: process.env.APP_MODE ?? 'demo' },
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${apiBase}/api/v1/:path*` }];
  },
};

export default nextConfig;