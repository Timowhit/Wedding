import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { labelSize, planMinWidthRem, PLAN_MIN_WIDTHS_REM } from '../../src/utils/floor-plan.js';

describe('floor plan sizes (REQ-001)', () => {
    it('labels are a sixtieth of the longest side, never larger than a small table', () => {
        assert.equal(labelSize({ width: 30, depth: 18, unit: 'ft' }), 0.5);
        assert.equal(labelSize({ width: 200, depth: 120, unit: 'ft' }), 1.6);
        assert.equal(labelSize({ width: '12.0', depth: '24.0', unit: 'm' }), 0.4, 'database numerics as strings');
        assert.equal(labelSize({ width: 100, depth: 60, unit: 'm' }), 0.5);
    });

    it('small and ordinary rooms fit their card as before', () => {
        for (const room of [
            { width: 60, depth: 40, unit: 'ft' },
            { width: 20, depth: 10, unit: 'ft' },
            { width: 18, depth: 12, unit: 'm' },
            { width: 100, depth: 300, unit: 'ft' }
        ])
            assert.equal(planMinWidthRem(room), 0, JSON.stringify(room));
    });

    it('larger venues get a minimum width, up to the largest for a 500 ft hall', () => {
        assert.equal(planMinWidthRem({ width: 120, depth: 80, unit: 'ft' }), 60);
        assert.equal(planMinWidthRem({ width: 200, depth: 120, unit: 'ft' }), 80);
        assert.equal(planMinWidthRem({ width: 60, depth: 30, unit: 'm' }), 80);
        assert.equal(planMinWidthRem({ width: 500, depth: 500, unit: 'ft' }), PLAN_MIN_WIDTHS_REM.at(-1));
    });
});
