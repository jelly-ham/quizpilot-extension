import type { Answer } from '@quizpilot/shared';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { ContentApi } from './index';

const sendMessage = vi.fn((_msg: unknown) => Promise.resolve());

beforeAll(async () => {
  const chrome = (globalThis as unknown as { chrome: Record<string, unknown> }).chrome;
  chrome.runtime = { id: 'test-extension', sendMessage };
  await import('./index');
});

const api = () => (globalThis as unknown as { __quizpilot: ContentApi }).__quizpilot;

describe('content script answer watch', () => {
  it('reports the verdicts when continuous mode moves on, before the page swaps questions', async () => {
    document.body.innerHTML = `<main><form>
      <div><p>2 + 2 = ?</p>
        <label><input type="radio" name="q1" value="a"> A. 3</label>
        <label><input type="radio" name="q1" value="b"> B. 4</label></div>
    </form></main>`;
    const read = api().extract();
    expect(read.questions).toHaveLength(1);
    const id = read.questions[0]!.question.id;
    const answer: Answer = { id, kind: 'single', choice: 'B', model: 'm' };
    const outcomes = await api().fill({
      answers: [answer],
      humanize: false,
      watch: { runId: 'run-next', share: false },
    });
    expect(outcomes).toEqual([{ id, ok: true }]);

    // Continuous mode is about to press "next"; the page will empty the options on its way.
    api().flushWatch();
    for (const input of document.querySelectorAll('input')) input.checked = false;

    const sent = sendMessage.mock.calls.map(([msg]) => msg);
    expect(sent).toContainEqual({
      type: 'qp:verdicts',
      runId: 'run-next',
      verdicts: [{ id, verdict: 'kept' }],
    });
  });
});
