import { each, type Rule, type RuleHit } from './types';

export const email: Rule = {
  id: 'email',
  views: ['line'],
  find(text) {
    const hits: RuleHit[] = [];
    // A space around "@" is allowed because OCR often splits it off.
    for (const { start, end } of each(/[A-Za-z0-9._%+-]+ ?@ ?[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, text)) {
      hits.push({ category: 'email', start, end, confidence: 0.92 });
    }
    return hits;
  },
};
