import { useEffect, useRef, useState } from 'react';

/** Monaco's side-by-side diff of two texts, read-only. */
export function MonacoDiff({ left, right }) {
  const container = useRef(null);
  const [instance, setInstance] = useState(null);

  useEffect(() => {
    let editor = null;
    let disposed = false;
    import('./monaco').then(({ monaco }) => {
      if (disposed) return;
      editor = monaco.editor.createDiffEditor(container.current, {
        readOnly: true,
        automaticLayout: true,
        renderSideBySide: true,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        fontFamily: "'Geist Mono Variable', Consolas, monospace",
        fontSize: 12.5,
        lineNumbersMinChars: 3,
        renderOverviewRuler: false,
        wordWrap: 'on',
        diffWordWrap: 'on',
      });
      setInstance({ monaco, editor });
    });
    return () => {
      disposed = true;
      const model = editor?.getModel();
      editor?.dispose();
      model?.original.dispose();
      model?.modified.dispose();
    };
  }, []);

  useEffect(() => {
    if (!instance) return;
    const { monaco, editor } = instance;
    const old = editor.getModel();
    const language = left.trimStart().startsWith('{') || left.trimStart().startsWith('[') ? 'json' : 'plaintext';
    editor.setModel({ original: monaco.editor.createModel(left, language), modified: monaco.editor.createModel(right, language) });
    old?.original.dispose();
    old?.modified.dispose();
  }, [instance, left, right]);

  return <div ref={container} aria-label="Differences" className="h-full min-h-0 select-text" />;
}
