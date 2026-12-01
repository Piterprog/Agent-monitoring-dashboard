import { describe, it, expect, vi, afterEach } from 'vitest';
import { copyText } from './clipboard';

afterEach(() => { vi.restoreAllMocks(); });

describe('copyText', () => {
  it('uses the async clipboard when it works', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    expect(await copyText('sh x')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('sh x');
  });
  it('falls back to a hidden textarea + copy when the clipboard API refuses', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    const exec = vi.fn().mockReturnValue(true);
    (document as unknown as { execCommand: unknown }).execCommand = exec;
    expect(await copyText('sh y')).toBe(true);
    expect(exec).toHaveBeenCalledWith('copy');
  });
  it('reports failure when nothing worked (so the button does not lie)', async () => {
    Object.assign(navigator, { clipboard: undefined });
    (document as unknown as { execCommand: unknown }).execCommand = vi.fn().mockReturnValue(false);
    expect(await copyText('sh z')).toBe(false);
  });
});
