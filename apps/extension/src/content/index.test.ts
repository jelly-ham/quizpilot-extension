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
      fillId: 'test',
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

it('undo after a partial retry restores the original state of both questions', async () => {
  document.body.innerHTML =
    '<main><form>' +
    [1, 2]
      .map(
        (i) =>
          '<div><p>Question ' +
          i +
          '?</p><label><input type="radio" name="q' +
          i +
          '" value="a"> A. Red</label><label><input type="radio" name="q' +
          i +
          '" value="b"> B. Blue</label></div>',
      )
      .join('') +
    '</form></main>';
  const qs = api().extract().questions;
  expect(qs).toHaveLength(2);
  const [a, b] = qs.map(({ question }) => ({
    id: question.id,
    kind: 'single' as const,
    model: 'test',
    choice: 'B',
  }));
  const opts = { fillId: 'retry', humanize: false };
  const first = await api().fill({ ...opts, answers: [a!, { ...b!, choice: undefined }] });
  expect(first.map((o) => o.ok)).toEqual([true, false]);
  expect(await api().fill({ ...opts, answers: [b!] })).toEqual([{ id: b!.id, ok: true }]);
  expect(document.querySelectorAll('input:checked')).toHaveLength(2);
  expect(await api().undo()).toBe(true);
  expect(document.querySelectorAll('input:checked')).toHaveLength(0);
});
