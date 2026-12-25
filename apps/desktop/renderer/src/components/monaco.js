// Loaded on demand by CodeEditor. Only the editor features and languages the app uses are included.
import * as monaco from 'monaco-editor/editor/editor.api.js';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import 'monaco-editor/features/bracketMatching/register.js';
import 'monaco-editor/features/clipboard/register.js';
import 'monaco-editor/features/contextmenu/register.js';
import 'monaco-editor/features/cursorUndo/register.js';
import 'monaco-editor/features/find/register.js';
import 'monaco-editor/features/folding/register.js';
import 'monaco-editor/features/indentation/register.js';
import 'monaco-editor/features/linesOperations/register.js';
import 'monaco-editor/features/multicursor/register.js';
import 'monaco-editor/features/wordOperations/register.js';
import 'monaco-editor/languages/definitions/graphql/register.js';
import 'monaco-editor/languages/definitions/html/register.js';
// Colours the playground's components. It understands JSX well enough to read.
import 'monaco-editor/languages/definitions/javascript/register.js';
import 'monaco-editor/languages/definitions/xml/register.js';

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

// Monaco's own JSON support reports {{variables}} as errors, so this only colours them.
monaco.languages.register({ id: 'json' });
monaco.languages.setLanguageConfiguration('json', {
  brackets: [
    ['{', '}'],
    ['[', ']'],
  ],
  autoClosingPairs: [
    { open: '{', close: '}' },
    { open: '[', close: ']' },
    { open: '"', close: '"', notIn: ['string'] },
  ],
});
const VARIABLE = [/\{\{\s*[A-Za-z_][\w.-]*\s*\}\}/, 'variable'];
monaco.languages.setMonarchTokensProvider('json', {
  tokenizer: {
    root: [
      VARIABLE,
      [/"(?=(?:[^"\\]|\\.)*"\s*:)/, 'string.key', '@key'],
      [/"/, 'string', '@string'],
      [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, 'number'],
      [/\b(?:true|false|null)\b/, 'keyword'],
      [/[{}[\]]/, '@brackets'],
    ],
    key: [VARIABLE, [/[^"\\{]+|\\.|\{/, 'string.key'], [/"/, 'string.key', '@pop']],
    string: [VARIABLE, [/[^"\\{]+|\\.|\{/, 'string'], [/"/, 'string', '@pop']],
  },
});

// Monaco cannot read CSS variables, so these repeat the colours in index.css.
function defineTheme(name, base, colors, { key, string, number, keyword, variable }) {
  monaco.editor.defineTheme(name, {
    base,
    inherit: true,
    rules: [
      { token: 'string.key.json', foreground: key },
      { token: 'string', foreground: string },
      { token: 'number', foreground: number },
      { token: 'keyword', foreground: keyword },
      { token: 'variable', foreground: variable, fontStyle: 'bold' },
    ],
    colors,
  });
}
defineTheme(
  'reqo-dark',
  'vs-dark',
  { 'editor.background': '#14161a', 'editorLineNumber.foreground': '#4d5563' },
  { key: 'A9C4FF', string: '8FD6AC', number: 'E8B75A', keyword: 'B9A0F5', variable: '6F9BFF' },
);
defineTheme(
  'reqo-light',
  'vs',
  { 'editor.background': '#ffffff', 'editorLineNumber.foreground': '#a3aab8' },
  { key: '1F3F94', string: '147A45', number: '8A5A00', keyword: '6F42C1', variable: '2B5FE3' },
);

const prefersDark = window.matchMedia('(prefers-color-scheme: dark)');
const applyTheme = () => monaco.editor.setTheme(prefersDark.matches ? 'reqo-dark' : 'reqo-light');
prefersDark.addEventListener('change', applyTheme);
applyTheme();

export { monaco };
