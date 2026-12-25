import { useMemo, useState } from 'react';
import { MonacoDiff } from '@/components/MonacoDiff';
import { comparable, countChanges } from '@/lib/diff';

/**
 * Two bodies side by side, with the differences marked. JSON is indented the same way on both sides.
 *
 * @param before { label, text }, the older one, on the left
 * @param after  { label, text }
 */
export function DiffView({ before, after }) {
  const [ignoreVolatile, setIgnoreVolatile] = useState(true);
  const left = useMemo(() => comparable(before.text, ignoreVolatile), [before.text, ignoreVolatile]);
  const right = useMemo(() => comparable(after.text, ignoreVolatile), [after.text, ignoreVolatile]);
  const { added, removed } = useMemo(() => countChanges(left, right), [left, right]);
  const same = added === 0 && removed === 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2">
        <p data-testid="diff-summary" className={same ? 'text-success' : 'text-warning'}>
          {same ? 'The same' : `${removed} lines removed, ${added} added`}
        </p>
        <span className="text-muted-foreground">
          {before.label} → {after.label}
        </span>
        <label className="ml-auto flex items-center gap-2">
          <input
            type="checkbox"
            className="accent-primary"
            checked={ignoreVolatile}
            onChange={(event) => setIgnoreVolatile(event.target.checked)}
          />
          Ignore ids and times
        </label>
      </div>
      <div className="min-h-0 flex-1">
        <MonacoDiff left={left} right={right} />
      </div>
    </div>
  );
}
