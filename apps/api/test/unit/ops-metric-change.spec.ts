import { OPS_METRIC_HIGHER_IS_BETTER, OpsMetricKey, opsMetricChange } from '@gaskiya/shared';
import { describe, expect, it } from 'vitest';

describe('KPI change colour: good or bad news, not up or down', () => {
  it('every metric says whether higher is better', () => {
    expect(Object.keys(OPS_METRIC_HIGHER_IS_BETTER).sort()).toEqual(
      [...OpsMetricKey.options].sort(),
    );
  });

  it('rises in cancellations and at-risk MRR are bad (red); falls are good', () => {
    expect(opsMetricChange('cancellations', 5, 2)).toEqual({ diff: 3, tone: 'bad' });
    expect(opsMetricChange('atRisk', 90_000, 45_000).tone).toBe('bad');
    expect(opsMetricChange('cancellations', 1, 4).tone).toBe('good');
    expect(opsMetricChange('atRisk', 0, 45_000).tone).toBe('good');
  });

  it('for the rest, a rise is good and a fall is bad', () => {
    for (const k of ['firms', 'trials', 'paying', 'mrr', 'signups', 'conversions'] as const) {
      expect(opsMetricChange(k, 10, 5).tone, k).toBe('good');
      expect(opsMetricChange(k, 5, 10).tone, k).toBe('bad');
    }
  });

  it('no change, or no figure 30 days ago, has no colour', () => {
    expect(opsMetricChange('mrr', 5, 5)).toEqual({ diff: 0, tone: null });
    expect(opsMetricChange('mrr', 5, null)).toEqual({ diff: null, tone: null });
  });
});
