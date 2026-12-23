import { z } from 'zod';
import { QuestionKind, type Question } from './question';

export const Answer = z.object({
  id: z.string().min(1).max(64),
  kind: QuestionKind,
  /** `single`: the chosen option key. */
  choice: z.string().optional(),
  /** `multi`: the chosen option keys. */
  choices: z.array(z.string()).optional(),
  /** `judge`: true / false. */
  bool: z.boolean().optional(),
  /** `fill`: one string per blank; `essay`: a single string. */
  text: z.union([z.string(), z.array(z.string())]).optional(),
  confidence: z.number().min(0).max(1).optional(),
  /** Re-answered by the reviewer model because the first answer's confidence was low. */
  reviewed: z.boolean().optional(),
  /** Model that produced the answer, e.g. `jev-latest`. */
  model: z.string(),
});
export type Answer = z.infer<typeof Answer>;

// Encode one text answer per destination, compatible with the existing paid API.
export const bankInstruction =
  'Use each option at most once. Return its key in text for each numbered position, in order.';
export function checkedAnswer(q: Question, answer: Answer): Answer | null {
  if (q.kind !== 'fill' && q.kind !== 'essay') return answer;
  const values = Array.isArray(answer.text) ? answer.text : [answer.text ?? ''];
  if (
    !values.length ||
    values.some((v) => !v.trim() || /^(?:<\s*(?:blank\s*#?\d*|answer)\s*>|_{3,})$/i.test(v.trim()))
  )
    return null;
  const visionBank = q.source === 'vision' && !!q.options?.length;
  if (q.kind !== 'fill' || (q.context !== bankInstruction && !visionBank)) return answer;
  if (!q.options || (q.blanks !== undefined && values.length !== q.blanks)) return null;
  const selected = new Set<string>();
  const text: string[] = [];
  for (const v of values) {
    const key = v.trim().toUpperCase();
    const opt =
      q.options.find((o) => o.key.toUpperCase() === key) ??
      q.options.find((o) => o.text === v.trim());
    if (!opt?.text.trim() || selected.has(opt.key)) return null;
    selected.add(opt.key);
    text.push(opt.text);
  }
  return { ...answer, text };
}
