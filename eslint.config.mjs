// Iron rule #2: only the execute job may import platform writers.
// Everything else (api, web, engine/AI, other jobs) is read-only by construction.
// Backed up in CI by dependency-cruiser (.dependency-cruiser.cjs).
import tseslint from 'typescript-eslint';

const writerImports = {
  patterns: [
    { group: ['@ads/execute', '@ads/execute/*'], message: 'Only apps/worker/src/jobs/execute may import @ads/execute (iron rule #2).' },
  ],
};

export default tseslint.config(
  { ignores: ['**/dist/**', '**/.next/**', 'legacy/**'] },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: { 'no-restricted-imports': ['error', writerImports] },
  },
  {
    files: ['apps/worker/src/jobs/execute/**/*.ts', 'packages/execute/**/*.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
);
