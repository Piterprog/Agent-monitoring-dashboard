import { describe, it, expect } from 'vitest';
import { EDIT_TOOLS, isSyntheticPrompt } from '@av/shared';
import { isSyntheticPrompt as fromTranscript } from '../src/ingest/transcript.js';
import { FILE_TOOLS } from '../src/ingest/fileChanges.js';

describe('one rule for server and web (@av/shared)', () => {
  it('text Claude Code wrote itself is not a prompt; a typed one is', () => {
    expect(fromTranscript).toBe(isSyntheticPrompt);
    expect(isSyntheticPrompt('<command-name>/clear</command-name>')).toBe(true);
    expect(isSyntheticPrompt('  [Request interrupted by user]')).toBe(true);
    expect(isSyntheticPrompt('This session is being continued from a previous conversation that ran out of context.')).toBe(true);
    expect(isSyntheticPrompt('fix the build')).toBe(false);
  });
  it('the edit tools are one list', () => {
    expect(FILE_TOOLS).toBe(EDIT_TOOLS);
    expect([...EDIT_TOOLS].sort()).toEqual(['Edit', 'MultiEdit', 'NotebookEdit', 'Write']);
  });
});
