import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { useStoredState } from '@/hooks/useStoredState';
import { generateSnippet, LANGUAGES } from '@/lib/snippets';
import { createResolver } from '@/lib/variables';

/**
 * The request as code to copy: cURL for each shell, HTTPie, fetch, Python, Java or Kotlin, always up to date.
 * `variables` come from the selected environment. The choice is kept under the key cURL used before.
 */
export function CodePanel({ definition, variables }) {
  const [storedLanguage, setLanguage] = useStoredState('reqo.curl-shell');
  const language = LANGUAGES.some(([id]) => id === storedLanguage) ? storedLanguage : 'bash';
  const [filled, setFilled] = useState(false);
  const [copy, setCopy] = useState(null); // { code, worked }, so the message goes away when the code changes
  const code = generateSnippet(definition, language, filled ? createResolver(variables) : undefined);
  const latestCopy = copy?.code === code ? copy : null;

  if (!definition.url.trim()) return <p className="p-4 text-muted-foreground">Enter a URL to get its code.</p>;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2">
        <Select aria-label="Language" className="w-52" value={language} onChange={(event) => setLanguage(event.target.value)}>
          {LANGUAGES.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </Select>
        {variables.length > 0 && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              className="accent-primary"
              checked={filled}
              onChange={(event) => setFilled(event.target.checked)}
            />
            Fill in variables
          </label>
        )}
        <Button
          variant="outline"
          className="ml-auto"
          onClick={() =>
            navigator.clipboard.writeText(code).then(
              () => setCopy({ code, worked: true }),
              () => setCopy({ code, worked: false }),
            )
          }
        >
          {latestCopy?.worked ? <Check /> : <Copy />} {latestCopy?.worked ? 'Copied' : 'Copy'}
        </Button>
      </div>
      {latestCopy && !latestCopy.worked && (
        <p role="alert" className="px-4 pb-2 text-destructive">
          Copying did not work. Select the text instead.
        </p>
      )}
      {filled && <p className="px-4 pb-2 text-warning">This shows real values, including secrets.</p>}
      <pre
        aria-label="Code to copy"
        tabIndex={0}
        className="min-h-0 flex-1 overflow-auto px-4 pb-4 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap select-text"
      >
        {code}
      </pre>
    </div>
  );
}
