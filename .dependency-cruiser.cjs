/** Enforces module boundaries described in docs/design/00-architecture.md */
module.exports = {
  forbidden: [
    {
      name: 'only-execute-job-may-write',
      comment: 'Iron rule #2: @ads/execute is reachable only from the execute job.',
      severity: 'error',
      from: { pathNot: '^(apps/worker/src/jobs/execute|packages/execute)/' },
      to: { path: '^packages/execute/' },
    },
    {
      name: 'engine-is-pure',
      comment: 'Rules/AI engine must not talk to the DB or the network writers directly.',
      severity: 'error',
      from: { path: '^packages/engine/src/rules/' },
      to: { path: '^packages/(db|clients|execute)/' },
    },
    {
      name: 'web-goes-through-api',
      severity: 'error',
      from: { path: '^apps/web/' },
      to: { path: '^packages/(db|clients|execute|engine)/' },
    },
  ],
  options: { doNotFollow: { path: 'node_modules' }, tsConfig: { fileName: 'tsconfig.base.json' } },
};
