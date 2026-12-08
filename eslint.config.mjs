// @ts-check
/**
 * ═══ ESLint flat config — Aby's Studio 999 ═══
 *
 * A projekt korábban eslint-konfiguráció nélkül élt. A típusellenőrzést a
 * `tsc` végzi (az `npm run build` futtatja), ez a konfig a kódminőségre és
 * a React-hook-használatra koncentrál. A parszolást a Babel végzi
 * (TypeScript + JSX) — a typescript-eslint a TypeScript 7-et nem támogatja.
 */
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default [
  {
    ignores: [
      'node_modules/**',
      'build/**',
      'dist/**',
      'coverage/**',
      'test/fixtures/**',
      'live-results/**',
      '**/*.d.ts',
    ],
  },
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx,js,jsx,mjs,cjs}'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      parser: (await import('@babel/eslint-parser')).default,
      parserOptions: {
        requireConfigFile: false,
        babelOptions: {
          presets: [
            '@babel/preset-typescript',
            ['@babel/preset-react', { runtime: 'automatic' }],
          ],
        },
      },
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // A típusokkal kapcsolatos szabályokat a `tsc` kezeli:
      'no-undef': 'off',
      'no-unused-vars': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }],
      // A `void` a szándékosan eldobott promise-ok jelzése — hagyjuk.
      'no-void': 'off',
    },
  },
];
