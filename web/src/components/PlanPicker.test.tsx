import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PlanPicker, PlanConfirmBanner } from './PlanPicker';
import { effectivePlan } from '../plan';

describe('PlanPicker', () => {
  it('one tab stop: the checked plan; the arrows move the choice', () => {
    const onChange = vi.fn();
    render(<PlanPicker detected="pro" value={{ plan: 'pro', priceUsd: null }} onChange={onChange} />);
    const radios = screen.getAllByRole('radio');
    const i = radios.findIndex(r => r.getAttribute('aria-checked') === 'true');
    expect(radios.map(r => r.getAttribute('tabindex'))).toEqual(radios.map((_, j) => (j === i ? '0' : '-1')));
    fireEvent.keyDown(radios[i], { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ plan: radios[i + 1].getAttribute('data-plan') }));
  });

  it('the detected plan is pre-selected and marked "detected"', () => {
    render(<PlanPicker detected="team" value={{ plan: 'team', priceUsd: null }} onChange={() => {}} />);
    const team = screen.getByRole('radio', { name: /Team/ });
    expect(team).toHaveAttribute('aria-checked', 'true');
    expect(team.textContent).toContain('detected');
  });
  it('a plan with a public price just shows it — nothing to type', () => {
    const onChange = vi.fn();
    render(<PlanPicker detected="team" value={{ plan: 'team', priceUsd: 200 }} onChange={onChange} />);
    fireEvent.click(screen.getByRole('radio', { name: /Max/ }));
    expect(onChange).toHaveBeenLastCalledWith({ plan: 'max', priceUsd: null });
    expect(screen.getByRole('radio', { name: /Max/ }).textContent).toContain('$100');
  });
  it('Team / Enterprise ask for the seat price', () => {
    const onChange = vi.fn();
    render(<PlanPicker detected="team" value={{ plan: 'team', priceUsd: null }} onChange={onChange} />);
    const price = screen.getByLabelText('Seat price per month (USD)');
    expect(price).toHaveAttribute('placeholder', 'your price');
    fireEvent.change(price, { target: { value: '200' } });
    expect(onChange).toHaveBeenLastCalledWith({ plan: 'team', priceUsd: 200 });
  });
  it('a Team seat found in the account prices the card by itself; typing a price is only to change it', () => {
    render(<PlanPicker detected="team" seat={{ seat: 'Premium', priceUsd: 125 }} value={{ plan: 'team', priceUsd: null }} onChange={() => {}} />);
    expect(screen.getByRole('radio', { name: /Team/ }).textContent).toContain('$125 / seat / mo · Premium');
    expect(screen.getByLabelText('Seat price per month (USD)')).toHaveAttribute('placeholder', '125 — Premium seat, detected');
  });
  it('API key: no price field (you pay per token)', () => {
    render(<PlanPicker detected="api" value={{ plan: 'api', priceUsd: null }} onChange={() => {}} />);
    expect(screen.queryByLabelText('Seat price per month (USD)')).toBeNull();
  });
});

describe('PlanPicker seat price', () => {
  it('Team with a seat price set shows that price on its card, not "your price"', () => {
    render(<PlanPicker detected="team" value={{ plan: 'team', priceUsd: 200 }} onChange={() => {}} />);
    expect(screen.getByRole('radio', { name: /Team/ }).textContent).toContain('$200 / seat / mo');
    expect(screen.getByRole('radio', { name: /Enterprise/ }).textContent).toContain('your price');
  });
});

describe('effectivePlan', () => {
  it('the chosen plan, else the detected one', () => {
    expect(effectivePlan({ plan: null } as never, 'team')).toBe('team');
    expect(effectivePlan({ plan: 'max' } as never, 'team')).toBe('max');
  });
});

describe('PlanConfirmBanner', () => {
  it('names the detected plan; "Looks right" confirms, "Change plan" opens the plan settings', () => {
    const onConfirm = vi.fn(), onChange = vi.fn();
    render(<PlanConfirmBanner planLabel="Team" detected onConfirm={onConfirm} onChange={onChange} />);
    expect(screen.getByRole('status').textContent).toContain('Team');
    fireEvent.click(screen.getByRole('button', { name: 'Looks right' }));
    fireEvent.click(screen.getByRole('button', { name: 'Change plan' }));
    expect(onConfirm).toHaveBeenCalled();
    expect(onChange).toHaveBeenCalled();
  });
});

describe('PlanPicker for every plan', () => {
  const ids = ['free', 'pro', 'proAnnual', 'max', 'ultra', 'team', 'enterprise', 'api'] as const;
  it.each(ids)('%s selected: only that card is checked; a seat price field only for Team / Enterprise; the detected badge stays on the detected card', id => {
    render(<PlanPicker detected="max" value={{ plan: id, priceUsd: id === 'team' || id === 'enterprise' ? 200 : null }} onChange={() => {}} />);
    const checked = screen.getAllByRole('radio').filter(r => r.getAttribute('aria-checked') === 'true');
    expect(checked).toHaveLength(1);
    expect(checked[0].className).toContain('on');
    expect(!!screen.queryByLabelText('Seat price per month (USD)')).toBe(id === 'team' || id === 'enterprise');
    const det = screen.getAllByRole('radio').filter(r => r.textContent!.includes('detected'));
    expect(det).toHaveLength(1);
    expect(det[0].textContent).toContain('Max');
  });
  it('card prices match the plan line wording: per month, per seat for Team / Enterprise, per token for API, $0 for Free', () => {
    render(<PlanPicker detected="api" value={{ plan: 'enterprise', priceUsd: 60 }} onChange={() => {}} />);
    const card = (n: RegExp) => screen.getByRole('radio', { name: n }).querySelector('.mono')!.textContent;
    expect(card(/^Free/)).toBe('$0');
    expect(card(/^Pro\b(?! \(annual\))/)).toBe('$20 / mo');
    expect(card(/Pro \(annual\)/)).toBe('$17 / mo');
    expect(card(/^Enterprise/)).toBe('$60 / seat / mo');
    expect(card(/^Team/)).toBe('your price');
    expect(card(/^API key/)).toBe('per token');
  });
});

describe('PlanPicker seat price hint', () => {
  it('Team / Enterprise: the price field carries the published seat prices', () => {
    const { container, rerender } = render(<PlanPicker detected="team" value={{ plan: 'team', priceUsd: null }} onChange={() => {}} />);
    expect(container.querySelector('.seathint')!.textContent).toMatch(/Standard \$25.*Premium \$125/);
    rerender(<PlanPicker detected="team" value={{ plan: 'enterprise', priceUsd: null }} onChange={() => {}} />);
    expect(container.querySelector('.seathint')!.textContent).toMatch(/\$20 per seat/);
  });
});

describe('deferred fixes: plan words', () => {
  it('the account still unknown: no card is marked "detected"', () => {
    render(<PlanPicker detected={null} value={{ plan: 'api', priceUsd: null }} onChange={() => {}} />);
    expect(screen.getAllByRole('radio').filter(r => r.textContent!.includes('detected'))).toHaveLength(0);
  });
  it('the banner names the plan in force: a chosen plan is not called "detected"', () => {
    render(<PlanConfirmBanner planLabel="Max" detected={false} onConfirm={() => {}} onChange={() => {}} />);
    const t = screen.getByRole('status').textContent!;
    expect(t).toContain('Max');
    expect(t).not.toContain('detected');
  });
});
