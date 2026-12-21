import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { isCurl } from '@/lib/curl-parse';
import { cn } from '@/lib/utils';
import { METHOD_COLORS, METHODS } from './definition';

/** The method, URL and Send button. Pasting a cURL command into the URL imports it. */
export function RequestBar({ definition, sending, disabled, onChange, onSend, onCancel, onPasteCurl, urlRef }) {
  const set = (changes) => onChange({ ...definition, ...changes });
  return (
    <form
      className="flex shrink-0 items-center gap-2 px-3 pb-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (sending) onCancel?.();
        else onSend();
      }}
    >
      <div className="flex h-10 min-w-0 flex-1 items-center rounded-lg border border-input bg-field focus-within:border-ring">
        <Select
          aria-label="Method"
          className={cn(
            'h-full w-28 rounded-r-none border-0 bg-transparent pl-3 font-mono text-xs font-semibold',
            METHOD_COLORS[definition.method],
          )}
          value={definition.method}
          onChange={(event) => set({ method: event.target.value })}
        >
          {METHODS.map((method) => (
            <option key={method} className={METHOD_COLORS[method]}>
              {method}
            </option>
          ))}
        </Select>
        <span className="h-5 w-px shrink-0 bg-input" />
        <Input
          ref={urlRef}
          aria-label="URL"
          className="h-full border-0 bg-transparent px-3 font-mono text-[13px] focus-visible:outline-none"
          placeholder="Enter a URL or paste a cURL command"
          spellCheck={false}
          value={definition.url}
          onChange={(event) => set({ url: event.target.value })}
          onPaste={(event) => {
            const text = event.clipboardData.getData('text');
            if (!isCurl(text)) return;
            event.preventDefault();
            onPasteCurl(text);
          }}
        />
      </div>
      {sending && onCancel ? (
        <Button type="submit" variant="outline" className="h-10 w-24 rounded-lg" title="Cancel (Esc)">
          Cancel
        </Button>
      ) : (
        <Button type="submit" className="h-10 w-24 rounded-lg" disabled={disabled || sending} title="Send (Ctrl+Enter)">
          {sending ? 'Sending…' : 'Send'}
        </Button>
      )}
    </form>
  );
}
