import { ArrowDown, ArrowUp, CircleX, Unplug } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { CopyButton } from '@/components/CopyButton';
import { Input } from '@/components/ui/input';
import { formatSize } from '@/features/requests/ResponsePanel';
import { cn } from '@/lib/utils';
import { api } from '@/services/api';
import { formatTime } from './time';

const INTERVAL_MS = 1000;

const KINDS = {
  sent: { icon: ArrowUp, label: 'Sent', color: 'text-amber-500' },
  received: { icon: ArrowDown, label: 'Received', color: 'text-success' },
  closed: { icon: Unplug, label: 'Closed', color: 'text-muted-foreground' },
  failed: { icon: CircleX, label: 'Failed', color: 'text-destructive' },
};

/** The messages of the WebSocket that a call opened, as they come, until it ends. */
export function SocketFrames({ callId }) {
  const [frames, setFrames] = useState(null);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState(() => new Set());
  const ended = frames?.some(({ direction }) => direction === 'closed' || direction === 'failed');

  useEffect(() => {
    let current = true;
    let timer;
    const load = () =>
      api.capture.frames(callId).then(
        (loaded) => {
          if (!current) return;
          setFrames(loaded);
          setError(null);
          if (!loaded.some(({ direction }) => direction === 'closed' || direction === 'failed')) {
            timer = setTimeout(load, INTERVAL_MS);
          }
        },
        (cause) => current && setError(cause.message),
      );
    load();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [callId]);

  const shown = useMemo(() => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    // With each one's place in the list, which stays as messages are added.
    return (frames ?? [])
      .map((frame, index) => [frame, index])
      .filter(([{ text }]) => words.every((word) => (text ?? '').toLowerCase().includes(word)));
  }, [frames, filter]);

  if (error) {
    return (
      <p role="alert" className="p-4 text-destructive">
        {error}
      </p>
    );
  }
  if (!frames) return null;
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5">
        <Input
          aria-label="Filter messages"
          className="h-7 w-56"
          placeholder="Filter messages"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
        <span className="flex-1" />
        <span className="text-xs text-muted-foreground tabular-nums">
          {frames.filter(({ direction }) => direction === 'sent' || direction === 'received').length} messages
          {ended ? '' : ', open'}
        </span>
      </div>
      {frames.length === 0 && <p className="p-4 text-muted-foreground">No message yet.</p>}
      <ol aria-label="Messages" className="min-h-0 flex-1 overflow-auto p-1">
        {shown.map(([frame, index]) => {
          const kind = KINDS[frame.direction];
          const Icon = kind.icon;
          const content = frame.text ?? (frame.base64 ? `Bytes, as base64: ${frame.base64}` : '');
          const expanded = open.has(index);
          return (
            <li key={index} className="group flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-accent">
              <Icon aria-label={kind.label} className={cn('mt-0.5 size-3.5 shrink-0', kind.color)} />
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                aria-expanded={expanded}
                onClick={() =>
                  setOpen((current) => {
                    const next = new Set(current);
                    if (next.has(index)) next.delete(index);
                    else next.add(index);
                    return next;
                  })
                }
              >
                <span className={cn('block font-mono text-xs break-all whitespace-pre-wrap', !expanded && 'line-clamp-3')}>
                  {content}
                </span>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {formatTime(frame.at)}
                  {(frame.direction === 'sent' || frame.direction === 'received') && ` · ${formatSize(frame.sizeBytes)}`}
                  {frame.truncated && ' · cut'}
                </span>
              </button>
              {content && (
                <span className="opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                  <CopyButton text={frame.text ?? frame.base64} name="the message" />
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
