import { describe, it, expect } from 'vitest';
import { resumeCommand, attachCommand } from './resume';

describe('resume', () => {
  it('quotes the path and resumes the session id', () => {
    expect(resumeCommand('/Users/p/my repo', 'abc-123')).toBe("cd '/Users/p/my repo' && claude --resume abc-123");
    expect(resumeCommand("/w/it's", 'x')).toBe("cd '/w/it'\\''s' && claude --resume x");
  });
  it('rejects unsafe session ids', () => {
    expect(() => resumeCommand('/w', 'a; rm -rf ~')).toThrow();
  });

  it('a background session is opened with claude attach <short id>, as Claude Code itself suggests', () => {
    expect(attachCommand('3b303fe4-9066-4cd8-854c-b4d9e7819160')).toBe('claude attach 3b303fe4');
    expect(() => attachCommand('x; rm -rf /')).toThrow();
  });
});
