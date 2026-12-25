import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Monaco needs a real browser. End-to-end tests cover it.
vi.mock('@/components/CodeEditor', () => ({
  CodeEditor: ({ value, onChange, readOnly, ariaLabel }) => (
    <textarea aria-label={ariaLabel} value={value} readOnly={readOnly} onChange={(e) => onChange?.(e.target.value)} />
  ),
}));

vi.mock('@/components/MonacoDiff', () => ({
  MonacoDiff: ({ left, right }) => (
    <div aria-label="Differences">
      <pre data-testid="diff-left">{left}</pre>
      <pre data-testid="diff-right">{right}</pre>
    </div>
  ),
}));

// jsdom has no layout to observe.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// Without a layout, every click looks like it lands on a panel's resize handle.
vi.mock('react-resizable-panels', () => ({
  Group: ({ children }) => <div>{children}</div>,
  Panel: ({ children }) => <div>{children}</div>,
  Separator: () => <hr />,
  useDefaultLayout: () => ({}),
}));

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  localStorage.clear();
});
