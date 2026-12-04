import { describe, it, expect } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import { useTips } from './kit';

function Chart() {
  const { box, mark, onKeyDown, layer } = useTips();
  return <div ref={box} onKeyDown={onKeyDown}>{['a', 'b', 'c'].map(k => <span key={k} data-testid={k} {...mark({ value: k, label: k })} />)}{layer}</div>;
}
const rect = (left: number, width: number) => ({ left, width, right: left + width, top: 0, bottom: 10, height: 10, x: left, y: 0, toJSON() {} }) as DOMRect;

describe('useTips', () => {
  it('a tooltip near an edge of the chart opens inwards instead of being cut off', () => {
    render(<Chart />);
    const box = screen.getByTestId('a').parentElement!;
    box.getBoundingClientRect = () => rect(0, 600);
    screen.getByTestId('a').getBoundingClientRect = () => rect(0, 10);
    screen.getByTestId('b').getBoundingClientRect = () => rect(300, 10);
    screen.getByTestId('c').getBoundingClientRect = () => rect(590, 10);
    fireEvent.mouseEnter(screen.getByTestId('c'));
    expect(screen.getByRole('tooltip').className).toMatch(/\bend\b/);
    fireEvent.mouseEnter(screen.getByTestId('a'));
    expect(screen.getByRole('tooltip').className).toMatch(/\bstart\b/);
    fireEvent.mouseEnter(screen.getByTestId('b'));
    expect(screen.getByRole('tooltip').className).not.toMatch(/\b(start|end)\b/);
  });
  it('a zoomed page (CSS zoom) still puts the tooltip over its mark', () => {
    render(<Chart />);
    const box = screen.getByTestId('a').parentElement!;
    // laid out 500 px wide, drawn 550 px wide (zoom 1.1)
    Object.defineProperty(box, 'offsetWidth', { value: 500 });
    box.getBoundingClientRect = () => rect(0, 550);
    screen.getByTestId('b').getBoundingClientRect = () => rect(270, 10);
    fireEvent.mouseEnter(screen.getByTestId('b'));
    expect(screen.getByRole('tooltip').style.left).toBe('250px');
  });
});
