import type { Anchor } from '../extract/generic';
type TextAnchor = Extract<Anchor, { type: 'text' }>;
const label = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const rows = (a: TextAnchor) => [...a.block.querySelectorAll<HTMLElement>('li[data-item-id]')];
const rowText = (el: Element) => label(el.querySelector('span'));
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function practiceValues(a: TextAnchor) {
  if (a.control === 'sequence') return rows(a).map(rowText);
  const names = new Set(a.bank?.map(label));
  return a.blanks.map((slot) => (names.has(label(slot)) ? label(slot) : ''));
}

// The site uses pointerdown on the row handle and window listeners for moves and release.
// Move upwards only, keeping the prefix already placed intact.
async function order(a: TextAnchor, wanted: string[]) {
  for (const [i, text] of wanted.entries()) {
    const list = rows(a);
    if (rowText(list[i]!) === text) continue;
    const handle = list.find((row) => rowText(row) === text)?.firstElementChild;
    if (!handle || !handle.isConnected || !handle.classList.contains('cursor-grab'))
      throw Error('Sequence is not editable');
    const r = handle.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const pointer = (target: EventTarget, type: string, y: number) =>
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
          pointerType: 'mouse',
          pointerId: 1,
          buttons: type === 'pointerup' ? 0 : 1,
        }),
      );
    const dest = list[i]!.getBoundingClientRect();
    const y = dest.top + dest.height / 4;
    pointer(handle, 'pointerdown', r.top + r.height / 2);
    try {
      await wait(40);
      pointer(window, 'pointermove', y);
      await wait(50);
    } finally {
      pointer(window, 'pointerup', y);
    }
    await wait(310);
    if (!a.block.isConnected || practiceValues(a)[i] !== text) throw Error('Sequence did not move');
  }
}

export async function applyPractice(a: TextAnchor, wanted: string[]) {
  const nonempty = wanted.filter(Boolean);
  const available = a.control === 'sequence' ? practiceValues(a) : a.bank!.map(label);
  if (
    !a.block.isConnected ||
    wanted.length !== a.blanks.length ||
    new Set(nonempty).size !== nonempty.length ||
    nonempty.some((t) => !available.includes(t))
  )
    throw Error('Question or options changed');
  if (a.control === 'sequence') return order(a, wanted);
  const slots = a.blanks as HTMLButtonElement[];
  // Use the site's accessible select-then-place controls, including when restoring a previous answer.
  for (const [i, value] of practiceValues(a).entries()) {
    if (value && wanted[i] !== value) {
      slots[i]!.click();
      await wait(20);
      if (practiceValues(a)[i]) throw Error('Could not clear previous answer');
    }
  }
  for (const [i, text] of wanted.entries()) {
    const slot = slots[i]!;
    if (!text || label(slot) === text) continue;
    const option = a.bank!.find((el) => label(el) === text);
    if (!option?.isConnected || option.disabled || !slot.isConnected || slot.disabled)
      throw Error('Option unavailable');
    if (!option.classList.contains('bg-primary-700')) option.click();
    await wait(20);
    slot.click();
    await wait(25);
    if (label(slot) !== text) throw Error('Option was not placed');
  }
}
