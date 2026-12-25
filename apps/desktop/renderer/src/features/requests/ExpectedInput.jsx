import { Input, Select } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { EXPECTED_HINTS, JSON_TYPES, takesExpected } from './checks';

/** The expected value of a check, in the shape its comparison needs: a type list, a schema box or a line. */
export function ExpectedInput({ operator, value, label = 'Expected', className, onChange }) {
  if (!takesExpected(operator)) return null;
  if (operator === 'IS_TYPE') {
    return (
      <Select aria-label={label} className={cn('h-8 w-28 shrink-0')} value={JSON_TYPES.includes(value) ? value : ''} onChange={(event) => onChange(event.target.value)}>
        <option value="" disabled>
          Type
        </option>
        {JSON_TYPES.map((type) => (
          <option key={type} value={type}>
            {type}
          </option>
        ))}
      </Select>
    );
  }
  if (operator === 'MATCHES_SCHEMA') {
    return (
      <textarea
        aria-label={label}
        className="min-h-20 w-full basis-full rounded-md border border-input bg-transparent px-2 py-1 font-mono text-xs"
        placeholder={EXPECTED_HINTS.MATCHES_SCHEMA}
        spellCheck={false}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  }
  return (
    <Input
      aria-label={label}
      className={className}
      placeholder={EXPECTED_HINTS[operator] ?? 'Value or {{variable}}'}
      spellCheck={false}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
