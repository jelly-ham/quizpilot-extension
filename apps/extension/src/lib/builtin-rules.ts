import type { SiteRule } from '../content/extract/rules';

/**
 * Layouts shipped with the extension, for sites the generic reader cannot read and that would
 * otherwise need a screenshot read with an image-capable model. Keyed like learned rules
 * (ruleKey: host + number-free path). A rule learned on this browser takes precedence, and a
 * shipped rule that stops matching falls back to the generic reader and to learning.
 */

/**
 * Vocabulary.com VocabTrainer: options are plain links (a[accesskey=1..4]) in div.choices. The
 * stem is the whole question box (the sentence in div.questionContent plus div.instructions,
 * e.g. "choose the synonym"), options excluded. Spelling questions have a text box instead.
 */
const VOCABULARY_COM: SiteRule = {
  version: 1,
  question: '.box-question-mode-points',
  stem: '.box-question',
  option: '.choices a[accesskey]',
  blank: 'input.wordspelling',
};

export const BUILT_IN_RULES: Readonly<Record<string, SiteRule>> = {
  'www.vocabulary.com/vocabtrainer/': VOCABULARY_COM,
  'www.vocabulary.com/lists/*/practice': VOCABULARY_COM,
};
