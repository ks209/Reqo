import { describe, expect, it } from 'vitest';
import { comparable, countChanges } from './diff';

describe('comparing bodies', () => {
  it('indents JSON the same way and can leave out ids and times', () => {
    const a = '{"id":1,"orderId":"o-1","name":"tea","createdAt":"2026-01-02T03:04:05Z","items":["3f2b8c1e-1d2a-4b3c-8d4e-5f6a7b8c9d0e"]}';
    const b = '{"id":2,"orderId":"o-2","name":"tea","createdAt":"2026-02-03T04:05:06Z","items":["0e9d8c7b-6a5f-4e3d-8c2b-1a0f9e8d7c6b"]}';
    expect(comparable(a, true)).toBe(comparable(b, true));
    expect(comparable(a)).not.toBe(comparable(b));
    expect(comparable(a, true)).toContain('"name": "tea"');
    expect(comparable('not json', true)).toBe('not json');
    expect(comparable(null)).toBe('');
  });

  it('counts the lines added and removed', () => {
    expect(countChanges('a\nb\nc', 'a\nc\nd\ne')).toEqual({ added: 2, removed: 1 });
    expect(countChanges('same', 'same')).toEqual({ added: 0, removed: 0 });
  });
});
