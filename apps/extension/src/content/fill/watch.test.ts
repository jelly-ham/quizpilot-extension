import type { Answer } from '@quizpilot/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, testLayout } from '../../test/dom';
import { extractGeneric } from '../extract/generic';
import { fillAnswers } from './fill';
import type { Anchor } from '../extract/generic';
import { AnswerWatch, questionIdentity, SETTLE_MS, suggested, WATCH_MS } from './watch';

const noSleep = { humanize: false, sleep: async () => {} };
const answer = (id: string, a: Partial<Answer>): Answer => ({
  id,
  kind: 'single',
  model: 'm',
  ...a,
});

function setup(html: string) {
  mount(html);
  return extractGeneric(document, testLayout);
}

const QUIZ = `
  <div id="q1"><p>Which is two?</p><label><input type="radio" name="a">one</label><label><input type="radio" name="a">two</label><label><input type="radio" name="a">three</label></div>
  <div id="q2"><p>Pick primes</p><label><input type="checkbox" name="b">2</label><label><input type="checkbox" name="b">3</label><label><input type="checkbox" name="b">4</label></div>`;

const inputs = () => [...document.querySelectorAll('input')];

beforeEach(() => {
  document.body.innerHTML = '';
});

async function filledWatch(share = false) {
  const [single, multi] = setup(QUIZ);
  await fillAnswers(
    [
      { anchor: single!.anchor, answer: answer('q1', { choice: 'B' }) },
      { anchor: multi!.anchor, answer: answer('q2', { kind: 'multi', choices: ['A', 'B'] }) },
    ],
    noSleep,
  );
  const send = vi.fn();
  const watch = new AnswerWatch('run-1', share, send, 0);
  // As the content script does: choice questions are compared with the answer given.
  watch.add('q1', single!.anchor, suggested(answer('q1', { choice: 'B' }), single!.anchor)!);
  watch.add(
    'q2',
    multi!.anchor,
    suggested(answer('q2', { kind: 'multi', choices: ['A', 'B'] }), multi!.anchor)!,
  );
  return { watch, send };
}

describe('AnswerWatch', () => {
  it('reports kept answers, a changed choice and a cleared one', async () => {
    const { watch, send } = await filledWatch();
    inputs()[2]!.click(); // q1: three instead of two
    inputs()[3]!.click(); // q2: untick 2
    inputs()[4]!.click(); // q2: untick 3, nothing left
    expect(watch.check(1)).toBe(false);
    watch.flush();
    watch.flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toEqual([
      { id: 'q1', verdict: 'changed' },
      { id: 'q2', verdict: 'cleared' },
    ]);
  });

  it('says which options the user ended up with only when sharing is on', async () => {
    const { watch, send } = await filledWatch(true);
    inputs()[0]!.click();
    watch.check(1);
    watch.flush();
    expect(send.mock.calls[0]![0]).toEqual([
      { id: 'q1', verdict: 'changed', picked: ['A'] },
      { id: 'q2', verdict: 'kept', picked: ['A', 'B'] },
    ]);
  });

  it('keeps the last verdict once a question leaves or its controls show another question', async () => {
    const { watch, send } = await filledWatch();
    inputs()[0]!.click(); // q1 changed…
    watch.check(1);
    document.getElementById('q1')!.remove(); // …then the page moved on
    // A quiz that reuses its inputs for the next question: new text, nothing ticked.
    document.querySelector('#q2 p')!.textContent = 'Next question';
    for (const i of inputs()) i.checked = false;
    expect(watch.check(2)).toBe(true);
    watch.flush();
    expect(send.mock.calls[0]![0]).toEqual([
      { id: 'q1', verdict: 'changed' },
      { id: 'q2', verdict: 'kept' },
    ]);
  });

  it('compares with the answer, so a page that settles after the fill is not a change', async () => {
    const [single] = setup(QUIZ);
    const send = vi.fn();
    const watch = new AnswerWatch('run-4', false, send, 0);
    // The site applies the click a tick later: nothing is checked yet when the watch starts.
    watch.add('q1', single!.anchor, suggested(answer('q1', { choice: 'B' }), single!.anchor)!);
    inputs()[1]!.checked = true;
    watch.check(1);
    watch.flush();
    expect(send.mock.calls[0]![0]).toEqual([{ id: 'q1', verdict: 'kept' }]);
  });

  it('does not read a class-only option under the pointer as picked', () => {
    mount(`<div><p>Pick one</p>
      <div class="opt sel" style="cursor:pointer">A. red</div>
      <div class="opt" style="cursor:pointer">B. blue</div></div>`);
    const [q] = extractGeneric(document, testLayout);
    expect(q!.anchor.type).toBe('choice');
    const send = vi.fn();
    const watch = new AnswerWatch('run-5', true, send, 0);
    watch.add('q1', q!.anchor, 'A');
    // Hovering B: the site's hover style adds the same class it uses for the chosen option.
    const anchor = q!.anchor;
    if (anchor.type !== 'choice') throw new Error('expected a choice question');
    const b = anchor.options[1]!.control;
    b.classList.add('active');
    vi.spyOn(b, 'matches').mockImplementation((sel: string) => sel === ':hover');
    watch.check(1);
    watch.flush();
    expect(send.mock.calls[0]![0]).toEqual([{ id: 'q1', verdict: 'kept', picked: ['A'] }]);
  });

  it('reports nothing once discarded (the user undid the fill)', async () => {
    const { watch, send } = await filledWatch();
    inputs()[0]!.click();
    watch.discard();
    watch.flush();
    expect(send).not.toHaveBeenCalled();
  });

  it('gives up after the watch period', async () => {
    const { watch } = await filledWatch();
    expect(watch.check(WATCH_MS + 1)).toBe(true);
  });

  it('assist mode: compares the user’s pick with the outlined suggestion', () => {
    const [single, multi] = setup(QUIZ);
    const send = vi.fn();
    const watch = new AnswerWatch('run-2', false, send, 0);
    const a1 = answer('q1', { choice: 'B' });
    const a2 = answer('q2', { kind: 'multi', choices: ['A', 'B'] });
    watch.add('q1', single!.anchor, suggested(a1, single!.anchor)!);
    watch.add('q2', multi!.anchor, suggested(a2, multi!.anchor)!);
    inputs()[1]!.click(); // q1: followed the suggestion
    watch.check(1);
    watch.flush(); // q2 never touched
    expect(send.mock.calls[0]![0]).toEqual([
      { id: 'q1', verdict: 'kept' },
      { id: 'q2', verdict: 'cleared' },
    ]);
  });

  it('notices edited text in blanks', async () => {
    const [blank] = setup(`<p>Capital of France: <input type="text"></p>`);
    await fillAnswers(
      [{ anchor: blank!.anchor, answer: answer('q1', { kind: 'fill', text: ['Paris'] }) }],
      noSleep,
    );
    const send = vi.fn();
    const watch = new AnswerWatch('run-3', true, send, 0);
    watch.add('q1', blank!.anchor);
    inputs()[0]!.value = 'Lyon';
    watch.check(1);
    watch.flush();
    // Typed text never leaves the page, even with sharing on.
    expect(send.mock.calls[0]![0]).toEqual([{ id: 'q1', verdict: 'changed' }]);
  });

  describe('a page moving to the next question', () => {
    /** A question whose stem sits outside its option block, as many quiz layouts have it. */
    function fixedStemQuiz() {
      mount(`<p id="stem">Which figure comes next? <img id="pic" src="/q1.png"></p>
        <div id="opts"><label><input type="radio" name="a">circle</label><label><input type="radio" name="a">square</label></div>`);
      const inputs = [...document.querySelectorAll('input')];
      const anchor: Anchor = {
        type: 'choice',
        control: 'radio',
        block: document.getElementById('opts')!,
        stemEls: [document.getElementById('stem')!],
        options: inputs.map((control, i) => ({ key: 'AB'[i]!, text: '', control })),
      };
      inputs[1]!.checked = true; // filled: B
      const send = vi.fn();
      const watch = new AnswerWatch('run-7', false, send, 0);
      watch.add('q1', anchor, 'B');
      const labels = [...document.querySelectorAll('label')];
      const next = (a: string, b: string, pic: string) => {
        labels[0]!.lastChild!.textContent = a;
        labels[1]!.lastChild!.textContent = b;
        document.getElementById('pic')!.setAttribute('src', pic);
      };
      return { anchor, inputs, watch, send, next };
    }

    it('tells questions with the same stem apart by their options and picture', () => {
      const { anchor, next } = fixedStemQuiz();
      const before = questionIdentity(anchor);
      next('triangle', 'star', '/q1.png');
      expect(questionIdentity(anchor)).not.toBe(before);
      next('circle', 'square', '/q2.png');
      expect(questionIdentity(anchor)).not.toBe(before);
    });

    it('is not read as the user clearing the answer', () => {
      const { inputs, watch, send, next } = fixedStemQuiz();
      // The page empties the options first, then shows the next question with the same stem.
      for (const i of inputs) i.checked = false;
      watch.check(1_000);
      next('triangle', 'star', '/q2.png');
      expect(watch.check(1_000 + SETTLE_MS - 1)).toBe(true);
      watch.flush();
      expect(send.mock.calls[0]![0]).toEqual([{ id: 'q1', verdict: 'kept' }]);
    });

    it('still reports an answer the user cleared well before moving on', () => {
      const { inputs, watch, send, next } = fixedStemQuiz();
      for (const i of inputs) i.checked = false;
      watch.check(1_000);
      next('triangle', 'star', '/q2.png');
      watch.check(1_000 + SETTLE_MS + 1);
      watch.flush();
      expect(send.mock.calls[0]![0]).toEqual([{ id: 'q1', verdict: 'cleared' }]);
    });

    it('keeps the answer when the page empties it just before unloading', () => {
      const { inputs, watch, send } = fixedStemQuiz();
      for (const i of inputs) i.checked = false;
      watch.check(1_000);
      watch.flush(1_500);
      expect(send.mock.calls[0]![0]).toEqual([{ id: 'q1', verdict: 'kept' }]);
    });

    it('still reports a real change made just before moving on', () => {
      const { inputs, watch, send, next } = fixedStemQuiz();
      inputs[0]!.checked = true;
      inputs[1]!.checked = false;
      watch.check(1_000);
      next('triangle', 'star', '/q2.png');
      watch.check(1_100);
      watch.flush();
      expect(send.mock.calls[0]![0]).toEqual([{ id: 'q1', verdict: 'changed' }]);
    });
  });

  describe('telling the page apart from the user', () => {
    function labelledQuiz(extra = '') {
      mount(`<div id="q"><p>Pick one</p>${extra}
        <label><input type="radio" name="a">red</label><label><input type="radio" name="a">blue</label>
        <button id="next">Next</button></div>`);
      const [q] = extractGeneric(document, testLayout);
      return {
        anchor: q!.anchor,
        inputs: inputs(),
        labels: [...document.querySelectorAll('label')],
      };
    }

    it('keeps the user’s pick when the site writes feedback into the options as they answer', () => {
      const { anchor, inputs, labels } = labelledQuiz();
      const send = vi.fn();
      const watch = new AnswerWatch('run-8', true, send, 0);
      watch.add('q1', anchor, 'A'); // assist mode suggested red
      inputs[1]!.checked = true; // the user picks blue…
      labels[1]!.append(' ✗ Incorrect'); // …and the site marks it at once
      expect(watch.check(1)).toBe(true);
      watch.flush();
      expect(send.mock.calls[0]![0]).toEqual([{ id: 'q1', verdict: 'changed', picked: ['B'] }]);
    });

    it('ignores lazy-loaded pictures and placeholders when telling questions apart', () => {
      const { anchor } = labelledQuiz(
        '<img id="lazy" src="data:image/gif;base64,R0lGOD" data-src="/fig1.png">',
      );
      const before = questionIdentity(anchor);
      document.getElementById('lazy')!.setAttribute('src', '/fig1.png'); // the loader swaps it in
      expect(questionIdentity(anchor)).toBe(before);
      document.getElementById('lazy')!.setAttribute('data-src', '/fig2.png'); // a new picture
      expect(questionIdentity(anchor)).not.toBe(before);
    });

    it('reads unlabelled options from their own text, not a timer beside them', () => {
      mount(`<div id="q"><p>Pick one</p><span id="timer">0:30</span>
        <input type="radio" name="a"> red <br><input type="radio" name="a"> blue</div>`);
      const [q] = extractGeneric(document, testLayout);
      const anchor: Anchor = { ...q!.anchor, stemEls: [document.querySelector('p')!] } as Anchor;
      const before = questionIdentity(anchor);
      document.getElementById('timer')!.textContent = '0:29';
      expect(questionIdentity(anchor)).toBe(before);
      document.querySelectorAll('input')[1]!.nextSibling!.textContent = ' green';
      expect(questionIdentity(anchor)).not.toBe(before);
    });

    it('counts a clear the user made just before moving on', () => {
      const { anchor, inputs } = labelledQuiz();
      inputs[0]!.checked = true;
      const send = vi.fn();
      const watch = new AnswerWatch('run-9', false, send, 0);
      watch.add('q1', anchor, 'A');
      inputs[0]!.checked = false; // the user unticks it…
      watch.noteInput(inputs[0]!, 1_000);
      watch.check(1_000);
      watch.flush(1_500); // …and submits right away
      expect(send.mock.calls[0]![0]).toEqual([{ id: 'q1', verdict: 'cleared' }]);
    });

    it('does not take a click on the Next button for the user clearing the answer', () => {
      const { anchor, inputs } = labelledQuiz();
      inputs[0]!.checked = true;
      const send = vi.fn();
      const watch = new AnswerWatch('run-10', false, send, 0);
      watch.add('q1', anchor, 'A');
      watch.noteInput(document.getElementById('next')!, 1_000);
      inputs[0]!.checked = false; // the page empties the options on its way to the next question
      watch.check(1_050);
      watch.flush(1_500);
      expect(send.mock.calls[0]![0]).toEqual([{ id: 'q1', verdict: 'kept' }]);
    });
  });
});
