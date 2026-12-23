export { bankInstruction, checkedAnswer } from '@quizpilot/shared';

export function practicePage(url: string) {
  const page = new URL(url);
  return page.origin === 'https://quiz.g3q.ai' && /^\/practice-quiz\/?$/.test(page.pathname);
}
