import { describe, it, expect } from 'vitest';
import { ktok, usd } from './format';

// numbers right under a unit boundary round up into the next unit, never "1000.0k" or "$1000.00"
describe('format — rounding at unit boundaries', () => {
  it('ktok', () => {
    expect(ktok(999_949)).toBe('999.9k');
    expect(ktok(999_950)).toBe('1.0M');
    expect(ktok(999_499)).toBe('999.5k');
    expect(ktok(999_950_000)).toBe('1.00B');
    expect(ktok(999.6)).toBe('1.0k');
    expect(ktok(999.4)).toBe('999');
  });
  it('usd', () => {
    expect(usd(999.994)).toBe('$999.99');
    expect(usd(999.995)).toBe('$1,000');
    expect(usd(0.004)).toBe('<$0.01');
    expect(usd(0.005)).toBe('$0.01');
  });
});
