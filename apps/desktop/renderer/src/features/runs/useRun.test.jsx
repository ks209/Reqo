import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/services/api';
import { useRun } from './useRun';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function started(get) {
  vi.spyOn(api.runs, 'start').mockResolvedValue({ id: 'r', status: 'RUNNING' });
  vi.spyOn(api.runs, 'get').mockImplementation(get);
  const { result } = renderHook(() => useRun());
  await act(() => result.current.start('w', null));
  return result;
}

it('goes on following a run after a look at it failed', async () => {
  let looks = 0;
  const result = await started(async () => {
    if (++looks < 4) throw new Error('The local backend did not respond.');
    return { id: 'r', status: 'PASSED' };
  });
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(result.current.run.status).toBe('PASSED');
  expect(result.current.error).toBeNull();
});

it('does not show a run as running for ever when it cannot be followed', async () => {
  const result = await started(async () => {
    throw new Error('The local backend did not respond.');
  });
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(result.current.run.status).toBe('INTERRUPTED');
  expect(result.current.error).toBe('The local backend did not respond.');
});
