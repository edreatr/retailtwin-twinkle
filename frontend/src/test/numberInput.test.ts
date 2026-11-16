import { describe, expect, it } from 'vitest';
import { parseNumberDraft } from '../components/ui';

describe('parseNumberDraft', () => {
  it.each(['', '-', '  ', 'abc', '.', ',', '1..2', '1x', 'NaN', 'Infinity'])('%j → null', (t) => {
    expect(parseNumberDraft(t, {})).toBeNull();
  });
  it('accepts partial decimals and comma decimals', () => {
    expect(parseNumberDraft('1.', {})).toBe(1);
    expect(parseNumberDraft('1,5', {})).toBe(1.5);
    expect(parseNumberDraft('0,25', { decimals: 2 })).toBe(0.25);
  });
  it('does not clamp per keystroke: "12" with min 4 is 12, not 42', () => {
    expect(parseNumberDraft('12', { min: 4 })).toBe(12);
    expect(parseNumberDraft('0.3', { min: 0.05 })).toBe(0.3);
  });
  it('clamps to min and max', () => {
    expect(parseNumberDraft('2', { min: 4 })).toBe(4);
    expect(parseNumberDraft('999', { min: 4, max: 200 })).toBe(200);
  });
  it('rounds to decimals', () => {
    expect(parseNumberDraft('1.23456', { decimals: 2 })).toBe(1.23);
    expect(parseNumberDraft('1.235', { decimals: 1 })).toBe(1.2);
    expect(parseNumberDraft('7.6', { decimals: 0 })).toBe(8);
  });
  it('keeps the minus sign', () => {
    expect(parseNumberDraft('-45', {})).toBe(-45);
    expect(parseNumberDraft('-45', { min: -360, max: 360, decimals: 0 })).toBe(-45);
  });
});
