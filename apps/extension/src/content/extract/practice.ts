import { Question } from '@quizpilot/shared';
import { bankInstruction } from '../../lib/practice';
import type { Rect } from '../../lib/protocol';
import { finish, isJudge, type Extracted } from './generic';
import { domLayout, type Layout } from './layout';

const label = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
export function readPractice(
  root: ParentNode,
  layout: Layout = domLayout,
  region?: Rect,
): Extracted | null {
  const cards = [...root.querySelectorAll('[data-quiz-question-card]')].filter((c) =>
    layout.visible(c),
  );
  if (cards.length !== 1) return null;
  const card = cards[0]!;
  const heading = card.querySelector(':scope > h2');
  const body = card.querySelector(':scope > div');
  if (!body) return null;
  // textContent includes hidden descendants. Require every nonempty text run to be
  // rendered inside the selection, including nested and unwrapped pairing labels.
  if (region) {
    for (const root of [heading, body]) {
      if (!root) continue;
      const doc = root.ownerDocument;
      const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const range = doc.createRange();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.trim()) continue;
        const parent = node.parentElement;
        if (
          !parent ||
          !layout.visible(parent) ||
          (parent.checkVisibility &&
            !parent.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        )
          return null;
        range.selectNodeContents(node);
        const rects = Array.from(range.getClientRects?.() ?? []);
        if (
          !rects.length ||
          rects.some(
            (r) =>
              r.width <= 0 ||
              r.height <= 0 ||
              r.left < region.x ||
              r.top < region.y ||
              r.right > region.x + region.width ||
              r.bottom > region.y + region.height,
          )
        )
          return null;
      }
    }
  }
  const stemEls = heading ? [heading] : [];
  const choices = [...body.querySelectorAll('button[aria-pressed]')];
  if (choices.length >= 2 && choices.length <= 26 && heading && label(heading)) {
    if (choices.some((el) => el.matches(':disabled') || !layout.visible(el) || !label(el)))
      return null;
    const options = choices.map((control, i) => ({
      control,
      text: label(control),
      key: String.fromCharCode(65 + i),
    }));
    return finish(
      'q1',
      isJudge(options) ? 'judge' : 'single',
      label(heading),
      { type: 'choice', control: 'radio', block: body, stemEls, options },
      layout,
    );
  }
  const rows = [...body.querySelectorAll<HTMLElement>('li[data-item-id]')];
  const bank = [...body.querySelectorAll<HTMLButtonElement>('button[draggable]')];
  const slots = [...body.querySelectorAll<HTMLButtonElement>('button:not([draggable])')];
  let stem = label(heading);
  let texts: string[];
  let targets: HTMLElement[];
  let control: 'sequence' | 'matching' | 'bank';
  if (rows.length >= 2 && stem) {
    control = 'sequence';
    targets = rows;
    // The bank must stay stable when the user reorders the list.
    texts = rows.map((row) => label(row.querySelector('span'))).sort();
    stem += '\nArrange the options from first to last.';
  } else if (bank.length && slots.length && bank.length >= slots.length) {
    control = heading ? 'matching' : 'bank';
    targets = slots;
    texts = bank.map(label);
    if (heading) {
      const left = slots.map((slot) => label(slot.previousElementSibling));
      if (!stem || left.some((s) => !s)) return null;
      stem += '\n' + left.map((s, i) => i + 1 + '. ' + s).join('\n');
    } else {
      const line = slots[0]!.parentElement;
      if (!line || slots.some((s) => s.parentElement !== line)) return null;
      stem = [...line.children]
        .map((el) =>
          el.matches('button') ? '___' + (slots.indexOf(el as HTMLButtonElement) + 1) : label(el),
        )
        .join(' ');
      if (!line.querySelector('span')) return null;
    }
  } else return null;
  if (
    targets.length > 50 ||
    texts.length > 50 ||
    targets.some((el) => el.matches(':disabled') || !layout.visible(el)) ||
    bank.some((el) => !layout.visible(el)) ||
    texts.some((s) => !s) ||
    new Set(texts).size !== texts.length
  )
    return null;
  const result = Question.safeParse({
    id: 'q1',
    kind: 'fill',
    stem,
    context: bankInstruction,
    blanks: targets.length,
    options: texts.map((text, i) => ({ key: 'K' + (i + 1), text })),
  });
  if (!result.success) return null;
  const hit = finish(
    'q1',
    'fill',
    stem,
    { type: 'text', control, block: body, stemEls, blanks: targets, bank },
    layout,
    { blanks: targets.length },
  );
  return { ...hit, question: result.data };
}
