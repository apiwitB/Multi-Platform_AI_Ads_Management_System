import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/** Load the workspace .env without replacing values already supplied by the shell/container. */
export function loadEnvFile(): string | undefined {
  let directory = process.cwd();
  for (let depth = 0; depth < 8; depth++) {
    const candidate = resolve(directory, '.env');
    if (existsSync(candidate)) {
      process.loadEnvFile(candidate);
      return candidate;
    }
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return undefined;
}
