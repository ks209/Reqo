import { useEffect, useRef, useState } from 'react';

/** A Monaco editor. `language` is "json", "graphql", "html", "xml", "javascript" or "plaintext". */
export function CodeEditor({ value, onChange, language, readOnly = false, ariaLabel }) {
  const container = useRef(null);
  const [instance, setInstance] = useState(null);
  const latest = useRef({ value, onChange });
  useEffect(() => {
    latest.current = { value, onChange };
  });

  useEffect(() => {
    let editor = null;
    let model = null;
    let disposed = false;
    import('./monaco').then(({ monaco }) => {
      if (disposed) return;
      model = monaco.editor.createModel(latest.current.value, 'plaintext');
      editor = monaco.editor.create(container.current, {
        model,
        automaticLayout: true,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        fontFamily: "'Geist Mono Variable', Consolas, monospace",
        fontSize: 12.5,
        lineNumbersMinChars: 3,
        tabSize: 2,
        renderLineHighlight: 'none',
        wordWrap: 'on',
        overviewRulerLanes: 0,
        overviewRulerBorder: false,
        hideCursorInOverviewRuler: true,
      });
      model.onDidChangeContent(() => {
        const next = model.getValue();
        if (next !== latest.current.value) latest.current.onChange?.(next);
      });
      setInstance({ monaco, editor, model });
    });
    return () => {
      disposed = true;
      editor?.dispose();
      model?.dispose();
    };
  }, []);

  useEffect(() => {
    if (instance && instance.model.getValue() !== value) instance.model.setValue(value);
  }, [instance, value]);

  useEffect(() => {
    instance?.monaco.editor.setModelLanguage(instance.model, language);
  }, [instance, language]);

  useEffect(() => {
    instance?.editor.updateOptions({ readOnly, domReadOnly: readOnly, tabFocusMode: readOnly, ariaLabel });
  }, [instance, readOnly, ariaLabel]);

  return <div ref={container} className="h-full min-h-0 select-text" />;
}
