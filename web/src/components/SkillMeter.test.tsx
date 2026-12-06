import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import type { SkillReport } from '@av/shared';
import { SkillMeter } from './SkillMeter';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const day = (ago: number) => new Date(NOW - ago * 86_400_000).toISOString().slice(0, 10);
const skill = (history: SkillReport['history']): SkillReport => ({ score: 40, rank: 'intermediate' as SkillReport['rank'], history });

describe('SkillMeter trend line', () => {
  it('two recent samples draw no line (it was a stray dash); a week of samples does', () => {
    const { container, rerender } = render(<SkillMeter skill={skill([{ day: day(1), score: 38 }, { day: day(0), score: 40 }])} entries={[]} onShow={() => {}} now={NOW} />);
    expect(container.querySelector('.sk-spark')).toBeNull();
    rerender(<SkillMeter skill={skill([10, 8, 6, 4, 2, 0].map((a, i) => ({ day: day(a), score: 30 + i * 2 })))} entries={[]} onShow={() => {}} now={NOW} />);
    expect(container.querySelector('.sk-spark')).not.toBeNull();
  });
});
