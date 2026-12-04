/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'seam-ui-store-domain',
      comment: 'Enforceable module rules (Architecture Doc §5.10): ui → store → domain.',
      severity: 'error',
      from: { path: '^src/ui' },
      to: { path: '^src/(domain|storage|viewport)', pathNot: '^src/(store|viewport)' },
    },
    {
      name: 'no-domain-upward-imports',
      comment: 'domain/ is pure — no imports above it.',
      severity: 'error',
      from: { path: '^src/domain' },
      to: { path: '^src/(ui|store|storage|viewport)' },
    },
    {
      name: 'storage-types-only',
      comment: 'storage/ and viewport/ depend on domain types only.',
      severity: 'warn',
      from: { path: '^src/(storage|viewport)' },
      to: { path: '^src/store' },
    },
    {
      name: 'no-storage-upward-imports',
      comment:
        'storage/ is the bottom seam: it may not reach up into store, ui or viewport.',
      severity: 'error',
      from: { path: '^src/storage' },
      to: { path: '^src/(store|ui|viewport)' },
    },
  ],
  options: { doNotFollow: { path: 'node_modules' }, tsPreCompilationDeps: true },
};
