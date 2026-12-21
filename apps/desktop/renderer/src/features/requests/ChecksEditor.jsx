import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { NEW_CHECK, OPERATORS, SOURCES } from './checks';

const FIELD = 'h-8 font-mono text-xs';

/** One line for each check: what to read, how to compare, and with what. */
export function ChecksEditor({ checks, onChange }) {
  const change = (index, changes) => onChange(checks.map((check, i) => (i === index ? { ...check, ...changes } : check)));
  // The first check is usually the status. After that, usually a value in the body.
  const next = checks.some(({ source }) => source === 'STATUS')
    ? { source: 'BODY', path: '$.', operator: 'EXISTS', expected: '' }
    : NEW_CHECK;

  return (
    <div className="space-y-1.5 p-2">
      {checks.length === 0 && (
        <p className="px-2 py-1 text-muted-foreground">
          Checks run on every response and show beside it. A workflow step that sends this request fails when one fails.
        </p>
      )}
      {checks.map((check, index) => (
        // Rows have no identity of their own.
        <div key={index} role="group" aria-label={`Check ${index + 1}`} className="flex items-center gap-1.5 px-2">
          <Select
            aria-label="Part of the response"
            className="h-8 w-28 shrink-0"
            value={check.source}
            onChange={(event) => change(index, { source: event.target.value, path: event.target.value === 'BODY' ? '$.' : '' })}
          >
            {Object.entries(SOURCES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
          {(check.source === 'BODY' || check.source === 'HEADER') && (
            <Input
              aria-label={check.source === 'BODY' ? 'Path' : 'Header name'}
              className={`${FIELD} w-48 shrink-0`}
              placeholder={check.source === 'BODY' ? '$.data.id' : 'Content-Type'}
              spellCheck={false}
              value={check.path}
              onChange={(event) => change(index, { path: event.target.value })}
            />
          )}
          <Select
            aria-label="Comparison"
            className="h-8 w-36 shrink-0"
            value={check.operator}
            onChange={(event) => change(index, { operator: event.target.value })}
          >
            {Object.entries(OPERATORS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
          {check.operator !== 'EXISTS' && (
            <Input
              aria-label="Expected"
              className={FIELD}
              placeholder="Value or {{variable}}"
              spellCheck={false}
              value={check.expected}
              onChange={(event) => change(index, { expected: event.target.value })}
            />
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            className="ml-auto shrink-0"
            aria-label={`Remove check ${index + 1}`}
            onClick={() => onChange(checks.filter((_, i) => i !== index))}
          >
            <X />
          </Button>
        </div>
      ))}
      <Button variant="ghost" className="h-7 px-2" onClick={() => onChange([...checks, next])}>
        <Plus /> Add check
      </Button>
    </div>
  );
}
