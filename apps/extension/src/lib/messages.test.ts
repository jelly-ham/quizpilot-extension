import { expect, it } from 'vitest';
import { answerErrorMessage, byokBillingHint } from './messages';

const failure = { id: 'q1', code: 'upstream', message: 'HTTP 402: subscription required' } as const;

it('offers an account alternative for provider billing errors in free mode', () => {
  const text = answerErrorMessage(failure, 'byok');
  expect(text).toContain('API Key');
  expect(text).toContain('注册或登录 QuizPilot');
  expect(byokBillingHint('billing_no_api_budget_configured')).toBe(text);
});

it('does not suggest changing a personal key for paid mode or unrelated failures', () => {
  expect(answerErrorMessage(failure, 'paid')).toContain('HTTP 402');
  expect(byokBillingHint('HTTP 500: request 402')).toBeUndefined();
});
