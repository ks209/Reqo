import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { blankRule, FAILURES, METHODS, OUTCOMES, ruleEffect, ruleLabel, ruleMatch, SPEEDS } from './rules';

/**
 * The rules that connected apps apply to their calls. Each change is saved at once.
 *
 * @param rules   the saved rules
 * @param onSave  saves the whole list; rejects with the backend's error
 * @param draft   a new rule to edit first, or null
 */
export function RulesDialog({ rules, onSave, draft = null, onClose }) {
  const [editing, setEditing] = useState(draft);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const save = async (next) => {
    setBusy(true);
    setError(null);
    try {
      await onSave(next);
      return true;
    } catch (cause) {
      const fields = Object.entries(cause.fields ?? {}).map(([name, message]) => `${name.replace(/^rules\[\d+\]\./, '')} ${message}`);
      setError([cause.message, ...fields].join(' '));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const isNew = editing && !rules.some(({ id }) => id === editing.id);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-auto">
        <DialogTitle>{editing ? (isNew ? 'New rule' : 'Edit the rule') : 'Rules for the phone'}</DialogTitle>
        <DialogDescription>
          Connected apps answer, slow down or fail the calls that a rule matches, as if the server or the network did. The
          first rule that matches a call is the one that counts. Apps forget the rules once capture stops.
        </DialogDescription>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {editing ? (
          <RuleForm
            rule={editing}
            busy={busy}
            onCancel={() => (draft && isNew ? onClose() : setEditing(null))}
            onSubmit={async (rule) => {
              const next = isNew ? [...rules, rule] : rules.map((saved) => (saved.id === rule.id ? rule : saved));
              if (await save(next)) setEditing(null);
            }}
          />
        ) : (
          <>
            {rules.length === 0 ? (
              <p className="py-3 text-muted-foreground">
                No rules yet. Add one here, or from a call: Change on the phone, then Mock, Slow down or Fail.
              </p>
            ) : (
              <ul aria-label="Rules" className="divide-y rounded-md border">
                {rules.map((rule) => (
                  <li key={rule.id} className="flex items-center gap-3 px-3 py-2">
                    <input
                      type="checkbox"
                      className="accent-primary"
                      aria-label={`Use the rule: ${ruleMatch(rule)}`}
                      checked={rule.enabled}
                      disabled={busy}
                      onChange={(event) =>
                        save(rules.map((saved) => (saved.id === rule.id ? { ...saved, enabled: event.target.checked } : saved)))
                      }
                    />
                    <span className={cn('min-w-0 flex-1', !rule.enabled && 'text-muted-foreground')}>
                      <span className="block truncate font-mono text-xs" title={ruleMatch(rule)}>
                        {ruleMatch(rule)}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {ruleEffect(rule)} · marked {ruleLabel(rule)}
                      </span>
                    </span>
                    <Button variant="ghost" size="icon" aria-label={`Edit the rule: ${ruleMatch(rule)}`} onClick={() => setEditing(rule)}>
                      <Pencil />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Delete the rule: ${ruleMatch(rule)}`}
                      disabled={busy}
                      onClick={() => save(rules.filter(({ id }) => id !== rule.id))}
                    >
                      <Trash2 />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex justify-between gap-2">
              <Button variant="outline" disabled={rules.length >= 50} onClick={() => setEditing(blankRule())}>
                <Plus /> Add a rule
              </Button>
              <Button onClick={onClose}>Done</Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function RuleForm({ rule: initial, busy, onCancel, onSubmit }) {
  const [rule, setRule] = useState(initial);
  const set = (changes) => setRule((current) => ({ ...current, ...changes }));
  const field = 'grid grid-cols-[8rem_1fr] items-center gap-3';
  return (
    <form
      aria-label="Rule"
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(rule);
      }}
    >
      <div className={field}>
        <span className="text-muted-foreground">Calls</span>
        <div className="flex gap-2">
          <Select aria-label="Method" className="w-28" value={rule.method} onChange={(event) => set({ method: event.target.value })}>
            {METHODS.map((method) => (
              <option key={method} value={method}>
                {method || 'Any'}
              </option>
            ))}
          </Select>
          <Input
            aria-label="URL contains"
            className="flex-1 font-mono text-xs"
            placeholder="URL contains, such as /v1/orders. Empty for every call."
            value={rule.urlContains}
            onChange={(event) => set({ urlContains: event.target.value })}
          />
        </div>
      </div>
      <div className={field}>
        <span className="text-muted-foreground">Then</span>
        <div role="radiogroup" aria-label="Then" className="flex w-fit rounded-md border p-0.5">
          {OUTCOMES.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={rule.outcome === id}
              onClick={() => set({ outcome: id })}
              className="rounded px-2.5 py-1 text-muted-foreground hover:text-foreground aria-checked:bg-accent aria-checked:text-foreground"
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {rule.outcome === 'MOCK' && (
        <>
          <div className={field}>
            <span className="text-muted-foreground">Response</span>
            <div className="flex gap-2">
              <Input
                aria-label="Status"
                type="number"
                min={100}
                max={599}
                className="w-24 tabular-nums"
                value={rule.status}
                onChange={(event) => set({ status: Number(event.target.value) })}
              />
              <Input
                aria-label="Content type"
                className="flex-1"
                placeholder="Content type"
                value={rule.contentType}
                onChange={(event) => set({ contentType: event.target.value })}
              />
            </div>
          </div>
          <div className="grid grid-cols-[8rem_1fr] gap-3">
            <span className="pt-1.5 text-muted-foreground">Body</span>
            <Textarea
              aria-label="Body"
              rows={6}
              spellCheck={false}
              className="font-mono text-xs"
              value={rule.body}
              onChange={(event) => set({ body: event.target.value })}
            />
          </div>
        </>
      )}
      {rule.outcome === 'FAIL' && (
        <div className={field}>
          <span className="text-muted-foreground">How</span>
          <Select aria-label="How it fails" className="w-48" value={rule.failure} onChange={(event) => set({ failure: event.target.value })}>
            {FAILURES.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </Select>
        </div>
      )}
      <div className={field}>
        <span className="text-muted-foreground">Wait first</span>
        <div className="flex items-center gap-2">
          <Input
            aria-label="Wait in seconds"
            type="number"
            min={0}
            max={120}
            step={0.1}
            className="w-24 tabular-nums"
            value={rule.delayMs / 1000}
            onChange={(event) => set({ delayMs: Math.round(Number(event.target.value) * 1000) })}
          />
          <span className="text-muted-foreground">seconds</span>
        </div>
      </div>
      {rule.outcome !== 'FAIL' && (
        <div className={field}>
          <span className="text-muted-foreground">Network</span>
          <Select
            aria-label="Network speed"
            className="w-48"
            value={rule.bytesPerSecond}
            onChange={(event) => set({ bytesPerSecond: Number(event.target.value) })}
          >
            {SPEEDS.map(([speed, label]) => (
              <option key={speed} value={speed}>
                {label}
              </option>
            ))}
          </Select>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Calls it changes are marked {ruleLabel(rule)}.</p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          Save the rule
        </Button>
      </div>
    </form>
  );
}
