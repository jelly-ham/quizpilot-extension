import { describe, expect, it, vi } from 'vitest';
import { single } from './helpers';
import { circuitBreaker, withFallback } from '../fallback';
import { ProviderError, type Provider } from '../types';

const provider = (id: string, model: string, fail?: string): Provider & { calls: number } => {
  const p = {
    id,
    model,
    calls: 0,
    capabilities: { choice: true, judge: true, freeText: true, vision: false },
    async solve() {
      p.calls++;
      if (fail) throw new ProviderError(fail as never, 'down');
      return {
        answers: [{ id: 'q', kind: 'single' as const, choice: 'A', model }],
        errors: [],
        usage: { inputTokens: 1, outputTokens: 1, costMicroUsd: 1 },
      };
    },
  };
  return p;
};

describe('withFallback', () => {
  it('keeps text failover in mixed batches and never sends figures to the text backup', async () => {
    const primary = provider('m', 'vision', 'timeout');
    const backup = provider('b', 'text');
    const solve = vi.spyOn(backup, 'solve');
    const p = withFallback(primary, backup, circuitBreaker());
    const text = single('q');
    const image = {
      ...single('image'),
      needsVision: true,
      images: [{ id: 'fig', dataUrl: 'data:image/webp;base64,AAAA' }],
    };
    for (let i = 0; i < 2; i++) {
      const out = await p.solve([text, image]);
      expect(out.answers.map((a) => a.id)).toEqual(['q']);
      expect(out.errors).toMatchObject([{ id: 'image', code: 'needs_vision' }]);
      expect(solve).toHaveBeenLastCalledWith([text], undefined);
    }
    expect(primary.calls).toBe(1);
    await expect(p.solve([image])).rejects.toMatchObject({ code: 'timeout' });
    expect(backup.calls).toBe(2);
  });

  it('uses the backup when the primary service fails, then skips the primary for a while', async () => {
    let t = 0;
    const breaker = circuitBreaker(60_000, () => t);
    const primary = provider('m', 'deepseek/deepseek-v4.1-flash', 'overloaded');
    const backup = provider('b', 'deepseek-chat');
    const p = withFallback(primary, backup, breaker);

    const first = await p.solve([]);
    expect(first.answers[0]!.model).toBe('deepseek-chat');
    expect(p.model).toBe('deepseek-chat');
    expect(primary.calls).toBe(1);

    await p.solve([]); // breaker open: straight to the backup
    expect(primary.calls).toBe(1);
    expect(backup.calls).toBe(2);

    t = 61_000; // cooled down: the primary is tried again
    await p.solve([]);
    expect(primary.calls).toBe(2);
  });

  it("doesn't fail over on the caller's own errors", async () => {
    const p = withFallback(provider('m', 'x', 'bad_request'), provider('b', 'y'), circuitBreaker());
    await expect(p.solve([])).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('reports the primary model when it answers', async () => {
    const p = withFallback(provider('m', 'x'), provider('b', 'y'), circuitBreaker());
    await p.solve([]);
    expect(p.model).toBe('x');
  });
});
