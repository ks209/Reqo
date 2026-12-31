// npm run lint. Catches mistakes, not style: formatting is left as written.
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

/** Marks components used in JSX, such as <Logo />, as used, which ESLint alone does not see. */
const jsxUsesVars = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    const mark = (name, node) => {
      let root = name;
      while (root.type === 'JSXMemberExpression') root = root.object;
      if (root.type === 'JSXIdentifier' && !/^[a-z]/.test(root.name)) context.sourceCode.markVariableAsUsed(root.name, node);
    };
    return { JSXOpeningElement: (node) => mark(node.name, node) };
  },
};

export default [
  { ignores: ['dist/**', 'release/**', 'bundle/**', 'test-results/**', 'playwright-report/**'] },
  js.configs.recommended,
  {
    files: ['renderer/**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser },
    },
    plugins: { 'react-hooks': reactHooks, reqo: { rules: { 'jsx-uses-vars': jsxUsesVars } } },
    rules: {
      'reqo/jsx-uses-vars': 'error',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'no-unused-vars': ['error', { args: 'none', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      // Reqo runs no code it is given, except in the playground's sandbox, which says so where it does.
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
    },
  },
  {
    files: ['renderer/**/*.test.{js,jsx}', 'renderer/src/test/**'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
  {
    files: ['electron/**/*.js', '*.config.{js,mjs}', 'e2e/**/*.{js,mjs}', 'scripts/**/*.{js,mjs}'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs', globals: { ...globals.node } },
    rules: {
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
      'no-eval': 'error',
      'no-new-func': 'error',
    },
  },
  {
    // Playwright fixtures are destructured, also when none is used, and page.evaluate runs in the page.
    files: ['e2e/**/*.{js,mjs}'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: { 'no-empty-pattern': 'off' },
  },
  {
    files: ['electron/test/**/*.js', '**/*.mjs'],
    languageOptions: { sourceType: 'module' },
  },
];
