import type { Answer, Verdict } from '@quizpilot/shared';
import type { Anchor } from '../extract/generic';
import { practiceValues } from './practice';
import { isChecked, wantedKeys } from './fill';

/**
 * Paid mode's answer records: after the extension fills a question (or, in assist mode, outlines
 * its suggestion), watch what the page ends up showing for it. When the user moves on, report
 * whether the answer stayed (kept), was replaced (changed) or emptied (cleared). Only this
 * verdict leaves the page, plus the chosen option keys when the user opted in to sharing.
 */

export interface WatchedVerdict {
  /** The question's id in this frame. */
  id: string;
  verdict: Verdict;
  picked?: string[];
}

/**
 * Options whose chosen state is only a class name (no input, no aria state). Sites style hover and
 * focus with the same classes (`active`, `on`), so such an option is not read while the pointer or
 * focus is on it.
 */
const classOnly = (el: Element) =>
  !(el instanceof HTMLInputElement) &&
  !el.hasAttribute('aria-pressed') &&
  !el.hasAttribute('aria-checked') &&
  !el.hasAttribute('aria-selected') &&
  el.querySelectorAll('input[type=radio], input[type=checkbox]').length === 0;

const unsettled = (el: Element) => {
  try {
    return el.matches(':hover') || el.matches(':focus-within');
  } catch {
    return false;
  }
};

/**
 * What a question shows now: chosen option keys, or the text in its blanks. `before` (the keys
 * read last time) stands in for class-only options under the pointer or focus.
 */
export function shownAnswer(
  anchor: Anchor,
  before?: string[],
): { value: string; picked: string[]; empty: boolean } {
  if (anchor.type === 'choice') {
    const picked = anchor.options
      .filter((o) =>
        anchor.select
          ? (o.control as HTMLOptionElement).selected
          : before && classOnly(o.control) && unsettled(o.control)
            ? before.includes(o.key)
            : isChecked(o.control),
      )
      .map((o) => o.key);
    return { value: [...picked].sort().join(','), picked, empty: picked.length === 0 };
  }
  const values = anchor.bank
    ? practiceValues(anchor)
    : anchor.blanks.map((el) =>
        el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
          ? el.value
          : (el.textContent ?? ''),
      );
  return { value: values.join('\u0001'), picked: [], empty: values.every((v) => !v.trim()) };
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * An option's text as the page shows it now: its label for an input, or else the text right after
 * it up to the next control. Never the whole parent, which may hold a timer or the other options.
 */
function optionText(el: Element): string {
  if (el instanceof HTMLOptionElement) return el.text;
  if (!(el instanceof HTMLInputElement)) return el.textContent ?? '';
  const label = el.labels?.[0] ?? el.closest('label');
  if (label) return label.textContent ?? '';
  let text = '';
  for (let n = el.nextSibling; n; n = n.nextSibling) {
    if (
      n instanceof Element &&
      (n.matches('input, select, textarea, br') || n.querySelector('input'))
    )
      break;
    text += n.textContent ?? '';
  }
  return text;
}

/**
 * A picture's lasting address: lazy loaders swap `src` from a placeholder to the real file after
 * the question is shown, so their `data-src` (when there is one) stands for the picture, and inline
 * placeholders (data: URLs) don't count.
 */
function pictureOf(img: Element): string {
  const src =
    img.getAttribute('data-src') ??
    img.getAttribute('data-lazy-src') ??
    img.getAttribute('src') ??
    '';
  return src.startsWith('data:') ? '' : src;
}

/**
 * What makes the question this question, to notice a page reusing the same controls for the next
 * one: its stem (the block's whole text when the stem sits inside it), its option texts and its
 * pictures. Tests with a fixed stem ("Which figure comes next?") differ only in the options or the
 * picture. A site adding feedback there ("✓ 回答正确") ends the watch early, with the answer shown
 * at that point.
 */
export function questionIdentity(anchor: Anchor): string {
  const stem = (anchor.stemEls.length ? anchor.stemEls : [anchor.block])
    .map((e) => e.textContent ?? '')
    .join(' ');
  const options = anchor.type === 'choice' ? anchor.options.map((o) => optionText(o.control)) : [];
  const pictures = [...anchor.stemEls, anchor.block]
    .flatMap((e) => [...e.querySelectorAll('img')].map(pictureOf))
    .filter(Boolean);
  return [stem, ...options, ...pictures].map(squash).join('\u0001');
}

/** The option keys an answer suggests, as shownAnswer() would show them; null if none. */
export function suggested(answer: Answer, anchor: Anchor): string | null {
  if (anchor.type !== 'choice') return null;
  try {
    return [...wantedKeys(answer, anchor)].sort().join(',');
  } catch {
    return null;
  }
}

interface Item {
  anchor: Anchor;
  expected: string;
  identity: string;
  verdict: Verdict;
  picked: string[];
  /** The reading before the last change, and when that change was seen. */
  before?: { verdict: Verdict; picked: string[]; at: number };
  /** When the user last clicked or typed in this question (noteInput). */
  touchedAt?: number;
  /** The question left the page (or the page reused its controls for another question). */
  done: boolean;
}

/**
 * Pages moving to the next question often empty the old one's options first and swap the text a
 * moment later. An emptying seen this shortly before the question left (or the page unloaded) is
 * the page, not the user: the reading before it stands.
 */
export const SETTLE_MS = 2_000;

/**
 * Longest a run's questions are watched, for pages that never unload or drop the questions;
 * whatever they show then is the verdict. Long enough for a long exam.
 */
export const WATCH_MS = 4 * 60 * 60_000;

export class AnswerWatch {
  private items = new Map<string, Item>();
  private sent = false;

  constructor(
    readonly runId: string,
    private readonly share: boolean,
    private readonly send: (verdicts: WatchedVerdict[]) => void,
    private readonly started = Date.now(),
  ) {}

  /**
   * Watch a question. `expected` is the answer it should show: the suggested option keys for
   * choice questions (so a page still settling after the fill isn't read as a change), and by
   * default what it shows now (blanks just filled).
   */
  add(id: string, anchor: Anchor, expected = shownAnswer(anchor).value) {
    // Read in full once; later reads fall back on it for options under the pointer.
    const shown = shownAnswer(anchor);
    this.items.set(id, {
      anchor,
      expected,
      identity: questionIdentity(anchor),
      verdict: verdictOf(shown, expected),
      picked: shown.picked,
      done: false,
    });
  }

  get size() {
    return this.items.size;
  }

  private update(item: Item, now: number) {
    if (item.done) return;
    const connected = item.anchor.block.isConnected;
    if (connected && questionIdentity(item.anchor) === item.identity) {
      this.read(item, now);
      return;
    }
    // The question changed around its controls: a site writing feedback into the options as the
    // user answers ("✓ Correct"), or the next question in the same controls. A choice is the
    // user's and counts; an empty reading is the next question and doesn't.
    if (connected && !shownAnswer(item.anchor, item.picked).empty) this.read(item, now);
    // Gone, or another question now: keep the last verdict seen.
    settle(item, now);
    item.done = true;
  }

  private read(item: Item, now: number) {
    const shown = shownAnswer(item.anchor, item.picked);
    const verdict = verdictOf(shown, item.expected);
    if (verdict !== item.verdict || shown.value !== [...item.picked].sort().join(','))
      item.before = { verdict: item.verdict, picked: item.picked, at: now };
    item.verdict = verdict;
    item.picked = shown.picked;
  }

  /**
   * A click or keystroke by the user (a trusted event) on `target`: an emptying right after one on
   * the question's own controls is the user clearing it, not the page moving on.
   */
  noteInput(target: Node, now = Date.now()) {
    for (const item of this.items.values()) {
      const { anchor } = item;
      const controls: Element[] =
        anchor.type === 'choice'
          ? [
              ...(anchor.select ? [anchor.select] : []),
              ...anchor.options.flatMap((o) => [
                o.control,
                ...(o.control instanceof HTMLInputElement ? [...(o.control.labels ?? [])] : []),
                ...[o.control.closest('label')].filter((l): l is HTMLLabelElement => !!l),
              ]),
            ]
          : anchor.blanks;
      // The answer controls and their labels only: a "Next" button in the block is not an answer.
      if (controls.some((c) => c.contains(target))) item.touchedAt = now;
    }
  }

  /** Re-reads every question. True once there is nothing left to watch. */
  check(now = Date.now()): boolean {
    for (const item of this.items.values()) this.update(item, now);
    return now - this.started > WATCH_MS || [...this.items.values()].every((i) => i.done);
  }

  /** Stops without reporting (the user undid the fill). */
  discard() {
    this.sent = true;
  }

  /** Reports the verdicts once (the page is leaving, the run moved on, or time is up). */
  flush(now = Date.now()) {
    if (this.sent || this.items.size === 0) return;
    this.sent = true;
    for (const item of this.items.values()) if (!item.done) settle(item, now);
    this.send(
      [...this.items].map(([id, i]) => ({
        id,
        verdict: i.verdict,
        ...(this.share && i.anchor.type === 'choice' ? { picked: i.picked } : {}),
      })),
    );
  }
}

const verdictOf = (shown: { value: string; empty: boolean }, expected: string): Verdict =>
  shown.value === expected ? 'kept' : shown.empty ? 'cleared' : 'changed';

/**
 * Undoes an emptying seen just before the question left (SETTLE_MS), unless the user had just
 * clicked or typed in the question: then the emptying is theirs.
 */
function settle(item: Item, now: number) {
  const userCleared =
    item.touchedAt !== undefined && item.before && item.touchedAt >= item.before.at - SETTLE_MS;
  if (
    item.verdict === 'cleared' &&
    item.before &&
    now - item.before.at < SETTLE_MS &&
    !userCleared
  ) {
    item.verdict = item.before.verdict;
    item.picked = item.before.picked;
  }
  item.before = undefined;
}
