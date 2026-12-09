import { each, type Rule, type RuleHit } from './types';

// Indian driving licence: state code, RTO code, year, serial (e.g. "KA01 20110012345"). The strict
// form is recognised alone; a looser form needs a licence label.
export const drivingLicence: Rule = {
  id: 'drivingLicence',
  views: ['line'],
  find(text, _view, ctx) {
    const hits: RuleHit[] = [];
    const strict: [number, number][] = [];
    for (const { start, end } of each(/(?<![A-Za-z0-9])[A-Z]{2}[- ]?\d{2}[- ]?(?:19|20)\d{2}[- ]?\d{7}(?![A-Za-z0-9])/, text)) {
      hits.push({ category: 'drivingLicence', start, end, confidence: ctx.hint('dl', start) ? 0.95 : 0.85 });
      strict.push([start, end]);
    }
    for (const { start, end } of each(/(?<![A-Za-z0-9])[A-Z]{1,3}[- ]?\d{2}[- ]?\d{9,12}(?![A-Za-z0-9])/, text)) {
      if (ctx.hint('dl', start) && !strict.some(([s, e]) => start < e && s < end)) hits.push({ category: 'drivingLicence', start, end, confidence: 0.8 });
    }
    return hits;
  },
};
