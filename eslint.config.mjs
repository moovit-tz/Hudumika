import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/coverage/**'],
  },
  ...tseslint.configs.recommended,
  {
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-unused-expressions': 'off',
      'prefer-const': 'off',
    },
  },
  {
    // Navigation goes through apps/web/src/lib/router.ts so products can move
    // to Next's router in one place (docs/NEXT_MIGRATION.md, phase 2c).
    files: ['apps/web/src/**/*.{ts,tsx}'],
    ignores: ['apps/web/src/lib/router.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [{ name: 'react-router-dom', message: "Import from lib/router.js instead (docs/NEXT_MIGRATION.md, phase 2c)." }] }],
    },
  },
);
