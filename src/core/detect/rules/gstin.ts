import { gstinChecksumValid } from '../validators/gstin';
import { each, type Rule, type RuleHit } from './types';

export const gstin: Rule = {
  id: 'gstin',
  views: ['line'],
  find(text) {
    const hits: RuleHit[] = [];
    for (const { start, end, m } of each(/(?<![A-Za-z0-9])\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z](?![A-Za-z0-9])/, text)) {
      if (gstinChecksumValid(m[0])) hits.push({ category: 'gstin', start, end, confidence: 0.95 });
      else if (Number(m[0].slice(0, 2)) >= 1 && Number(m[0].slice(0, 2)) <= 38) hits.push({ category: 'gstin', start, end, confidence: 0.7 });
    }
    return hits;
  },
};
