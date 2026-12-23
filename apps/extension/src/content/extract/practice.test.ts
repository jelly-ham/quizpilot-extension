import { it, expect, vi } from 'vitest';
import { mount, testLayout } from '../../test/dom';
import { readPractice } from './practice';
import { checkedAnswer, practicePage } from '../../lib/practice';
import { fillAnswers } from '../fill/fill';
import { formatAnswer } from '../../background/merge';

function card(inner: string, title = 'Match cities') {
  mount(
    `<div data-quiz-question-card>${title ? '<h2>' + title + '</h2>' : ''}<div>${inner}</div><div><button>Submit</button></div></div>`,
  );
  return readPractice(document, testLayout)!;
}
const bank =
  '<section><button draggable="true">Paris</button><button draggable="true">Tokyo</button></section>';
const targets =
  '<div><div>Japan</div><button>Drop here</button><div>France</div><button>Drop here</button></div>';
const answer = { id: 'q1', model: 'mock', kind: 'fill' as const, text: ['K2', 'K1'] };
it('keeps practice support scoped to the practice page, including URL fragments', () => {
  expect(practicePage('https://quiz.g3q.ai/practice-quiz#gb1')).toBe(true);
  expect(practicePage('https://quiz.g3q.ai/quiz/1')).toBe(false);
  expect(practicePage('https://other.test/practice-quiz')).toBe(false);
});
it('reads pairs and bank separately and rejects placeholders, unknown keys and repeated items', () => {
  const { question: q } = card(targets + bank);
  expect(q.stem).toContain('1. Japan\n2. France');
  expect(q.options?.map((o) => o.text)).toEqual(['Paris', 'Tokyo']);
  const a = checkedAnswer(q, answer)!;
  expect(formatAnswer(q, a)).toBe('1. Tokyo\n2. Paris');
  for (const text of [['K2', 'K2'], ['K1'], ['K3', 'K1'], ['<blank 1>', '<blank 2>']])
    expect(checkedAnswer(q, { ...answer, text })).toBeNull();
  expect(
    checkedAnswer(
      { ...q, context: undefined, source: 'vision' },
      { ...answer, text: ['Paris', '<blank 2>'] },
    ),
  ).toBeNull();
});
it('reads all inline blanks including a used bank item', () => {
  const hit = card(
    '<div><span>From</span><button>___ 1</button><span>to</span><button>Paris</button></div>' +
      bank.replace('draggable="true"', 'disabled draggable="false"'),
    '',
  );
  expect(hit.question.stem).toBe('From ___1 to ___2');
  expect(hit.question.blanks).toBe(2);
  expect(hit.question.options).toHaveLength(2);
});
it('keeps sequence labels separate from row numbers', () => {
  const hit = card(
    '<ul><li data-item-id="a"><span>Two</span><span>1</span></li><li data-item-id="b"><span>One</span><span>2</span></li></ul>',
    'Sort ascending',
  );
  expect(hit.question.options?.map((o) => o.text)).toEqual(['One', 'Two']);
});
it.each([
  ['Blue', 'Green', 'single'],
  ['True', 'False', 'judge'],
])('handles pressed buttons for %s', async (a, b, kind) => {
  const hit = card(
    `<button aria-pressed="false">${a}</button><button aria-pressed="false">${b}</button>`,
    'Pick one',
  );
  expect(hit.question.kind).toBe(kind);
  const btn = document.querySelector<HTMLButtonElement>('button[aria-pressed]')!;
  btn.onclick = () => btn.setAttribute('aria-pressed', 'true');
  await fillAnswers(
    [
      {
        anchor: hit.anchor,
        answer: { id: 'q1', kind: hit.question.kind, choice: 'A', bool: true, model: 'mock' },
      },
    ],
    { humanize: false },
  );
  expect(btn.getAttribute('aria-pressed')).toBe('true');
});
it('does not use the DOM fast path for cropped or ambiguous cards', () => {
  card(targets + bank);
  expect(readPractice(document, testLayout, { x: 100, y: 100, width: 10, height: 10 })).toBeNull();
  expect(card(targets + bank.replace('Tokyo', 'Paris'))).toBeNull();
});

it('shows actual option text for screenshot banks without a DOM context', () => {
  const q = {
    ...card(targets + bank).question,
    source: 'vision' as const,
    context: undefined,
    options: [
      { key: 'A', text: 'Paris' },
      { key: 'B', text: 'Tokyo' },
    ],
  };
  const a = checkedAnswer(q, { ...answer, text: ['b', 'A'] })!;
  expect(formatAnswer(q, a)).toBe('Tokyo；Paris');
  expect(checkedAnswer(q, { ...answer, text: ['B', 'B'] })).toBeNull();
});
it('keeps regular and lazy figures on the vision path', () => {
  expect(card(targets + bank + '<img src="map.png" width="260" height="180">').status).toBe(
    'figure',
  );
  expect(
    card(
      '<ul><li data-item-id="1"><span>Two</span><img data-src="two.png"></li><li data-item-id="2"><span>One</span></li></ul>',
    ).status,
  ).toBe('figure');
});

it('requires the rendered text of nested pairing labels inside the selection', () => {
  card(targets.replace('<div>Japan</div>', '<p><strong>Japan</strong></p>') + bank);
  const makeRange = document.createRange.bind(document);
  const mock = vi.spyOn(document, 'createRange').mockImplementation(() => {
    const r = makeRange();
    Object.defineProperty(r, 'getClientRects', {
      value: () => [new DOMRect(r.toString() === 'Japan' ? 5 : 50, 10, 25, 15)],
    });
    return r;
  });
  try {
    const full = { x: 0, y: 0, width: 130, height: 50 };
    expect(readPractice(document, testLayout, full)?.status).toBe('ok');
    expect(readPractice(document, testLayout, { ...full, x: 35 })).toBeNull();
    document.querySelector('strong')!.hidden = true;
    expect(readPractice(document, testLayout, full)).toBeNull();
  } finally {
    mock.mockRestore();
  }
});
