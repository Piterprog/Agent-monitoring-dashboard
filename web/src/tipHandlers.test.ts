import { describe, it, expect } from 'vitest';
import { askBlocked } from './tipHandlers';

describe('askBlocked', () => {
  it('unknown status (not checked yet) blocks with a reason, never a silent yes', () => {
    expect(askBlocked(null)).toMatch(/Checking/);
  });
  it('a running helper allows it; a stopped one says how to start it', () => {
    expect(askBlocked({ available: true, running: [] } as never)).toBeUndefined();
    expect(askBlocked({ available: false, running: [] } as never)).toMatch(/bridge\.sh/);
  });
});
