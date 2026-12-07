/**
 * Module boundaries from docs/design/00-architecture.md §4.
 *
 * Layers (a module may import only from layers below it, plus its own folder):
 *   shared < config < db < clients < engine < apps/worker
 * Side channels:
 *   packages/execute   → only apps/worker/src/jobs/execute may import it (iron rule #2)
 *   packages/engine/src/rules → pure: shared + config only (design 06)
 *   apps/web           → HTTP to apps/api only (design 09)
 *   apps/api           → never imports worker code or execute
 */
const execute = '^packages/execute/';
const executeCallers = '^(apps/worker/src/jobs/execute|packages/execute)/';

module.exports = {
  forbidden: [
    {
      name: 'only-execute-job-may-write',
      comment: 'Iron rule #2: @ads/execute is reachable only from the execute job.',
      severity: 'error',
      from: { pathNot: executeCallers },
      to: { path: execute },
    },
    {
      name: 'shared-is-leaf',
      comment: 'shared has no internal dependencies.',
      severity: 'error',
      from: { path: '^packages/shared/' },
      to: { path: '^packages/(config|db|clients|engine|execute)/' },
    },
    {
      name: 'config-only-uses-shared',
      severity: 'error',
      from: { path: '^packages/config/' },
      to: { path: '^packages/(db|clients|engine|execute)/' },
    },
    {
      name: 'db-no-upward-imports',
      severity: 'error',
      from: { path: '^packages/db/' },
      to: { path: '^packages/(clients|engine|execute)/' },
    },
    {
      name: 'clients-read-only-no-engine',
      comment: 'Clients never know about rules, AI or writers.',
      severity: 'error',
      from: { path: '^packages/clients/' },
      to: { path: '^packages/(engine|execute)/' },
    },
    {
      name: 'engine-never-writes',
      comment: 'Engine (rules, AI, policy) proposes only; it never imports the writers.',
      severity: 'error',
      from: { path: '^packages/engine/' },
      to: { path: execute },
    },
    {
      name: 'rules-are-pure',
      comment: 'engine/src/rules: pure functions, shared + config only.',
      severity: 'error',
      from: { path: '^packages/engine/src/rules/' },
      to: {
        path: '^packages/',
        pathNot: '^(packages/shared|packages/config|packages/engine/src/rules)/',
      },
    },
    {
      name: 'web-goes-through-api',
      comment: 'apps/web talks to apps/api over HTTP only.',
      severity: 'error',
      from: { path: '^apps/web/' },
      to: { path: '^(packages/(db|clients|execute|engine|config)|apps/(api|worker))/' },
    },
    {
      name: 'api-no-worker-or-writers',
      comment: 'API enqueues work; it never runs job code.',
      severity: 'error',
      from: { path: '^apps/api/' },
      to: { path: '^(apps/worker|packages/execute)/' },
    },
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsConfig: { fileName: 'tsconfig.base.json' },
    includeOnly: '^(apps|packages|tools)/',
  },
};
