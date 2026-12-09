import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import type { GitChangesResponse } from '@av/shared';
import { GitChanges, splitDiff } from './GitChanges';
import { HttpError } from '../api';

const DIFF = `diff --git a/src/a.ts b/src/a.ts
index 111..222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,2 +1,2 @@
 one
-two
+TWO
diff --git a/b.md b/b.md
deleted file mode 100644
--- a/b.md
+++ /dev/null
@@ -1 +0,0 @@
-gone
`;
const DATA: GitChangesResponse = {
  root: '/r', branch: 'main', truncated: false, diff: DIFF,
  files: [
    { path: 'src/a.ts', status: 'M', staged: false, added: 1, removed: 1 },
    { path: 'b.md', status: 'D', staged: true, added: 0, removed: 1 },
    { path: 'new.txt', status: '?', staged: false },
  ],
};

describe('splitDiff', () => {
  it('cuts a git diff into one body per file, headers dropped, from the first hunk', () => {
    const m = splitDiff(DIFF);
    expect([...m.keys()]).toEqual(['src/a.ts', 'b.md']);
    expect(m.get('src/a.ts')).toBe('@@ -1,2 +1,2 @@\n one\n-two\n+TWO');
    expect(m.get('b.md')).toBe('@@ -1 +0,0 @@\n-gone');
  });
  it('a rename is keyed by its new path; a quoted path is read back', () => {
    const m = splitDiff('diff --git a/x b/y\nsimilarity index 90%\nrename from x\nrename to y\n@@ -1 +1 @@\n-a\n+b\ndiff --git "a/sp ace" "b/sp ace"\n@@ -1 +1 @@\n-c\n+d\n');
    expect([...m.keys()]).toEqual(['y', 'sp ace']);
  });
});

describe('GitChanges', () => {
  it('a slow answer for the session shown before never replaces the new one', async () => {
    let first!: (r: GitChangesResponse) => void;
    const get = vi.fn((sid: string) => sid === 's1' ? new Promise<GitChangesResponse>(r => { first = r; }) : Promise.resolve({ ...DATA, branch: 'newer' }));
    const { rerender } = render(<GitChanges sessionId="s1" load={get} />);
    rerender(<GitChanges sessionId="s2" load={get} />);
    expect(await screen.findByText('newer')).toBeTruthy();
    await act(async () => { first({ ...DATA, branch: 'older' }); });
    expect(screen.queryByText('older')).toBeNull();
  });
  it('lists what git shows as changed, with the branch, and opens a file to its diff', async () => {
    const get = vi.fn().mockResolvedValue(DATA);
    const onCount = vi.fn();
    render(<GitChanges sessionId="s1" load={get} onCount={onCount} />);
    expect(await screen.findByText('main')).toBeTruthy();
    expect(get).toHaveBeenCalledWith('s1');
    expect(onCount).toHaveBeenCalledWith(3); // the Changes row's count follows what is shown
    expect(screen.getByText('3 uncommitted files')).toBeTruthy();
    expect(screen.getByTitle('Modified')).toBeTruthy();
    expect(screen.getByTitle('Deleted (staged)')).toBeTruthy();
    expect(screen.getByTitle('New, not in git yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /a\.ts/ }));
    expect(screen.getByRole('table', { name: 'Diff of src/a.ts' })).toBeTruthy();
    expect(screen.getByText('TWO')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /new\.txt/ }));
    expect(screen.getByText(/not in git yet: no diff/)).toBeTruthy();
  });
  it('a clean folder says so', async () => {
    render(<GitChanges sessionId="s1" load={vi.fn().mockResolvedValue({ ...DATA, files: [], diff: '' })} />);
    expect(await screen.findByText('Nothing uncommitted')).toBeTruthy();
  });
  it('not a repository / helper off: says why, in words', async () => {
    const { unmount } = render(<GitChanges sessionId="s1" load={vi.fn().mockRejectedValue(new HttpError('not a git repository', 400))} />);
    expect(await screen.findByText('This folder is not a git repository.')).toBeTruthy();
    unmount();
    render(<GitChanges sessionId="s1" load={vi.fn().mockRejectedValue(new HttpError('chat helper is not running', 503))} />);
    expect(await screen.findByText(/chat helper/i)).toBeTruthy();
  });
  it('a cut diff says it was cut; Refresh asks again', async () => {
    const get = vi.fn().mockResolvedValue({ ...DATA, truncated: true });
    render(<GitChanges sessionId="s1" load={get} />);
    expect(await screen.findByText(/too big to show whole/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  });
  it('Ask Claude to commit / to open a PR: a draft for the chat box (never sent by itself); only when the chat can take it', async () => {
    const onDraft = vi.fn();
    const { unmount } = render(<GitChanges sessionId="S" load={async () => ({ ...DATA, branch: 'feat/x' })} onDraft={onDraft} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ask Claude to commit' }));
    expect(onDraft.mock.calls[0][0]).toMatch(/^Commit the uncommitted changes/);
    expect(onDraft.mock.calls[0][0]).toMatch(/Do not push/);
    fireEvent.click(screen.getByRole('button', { name: 'Ask Claude to open a PR' }));
    expect(onDraft.mock.calls[1][0]).toMatch(/pull request for the branch feat\/x/);
    unmount();
    // nothing to commit → no commit draft; without onDraft → no buttons
    const r2 = render(<GitChanges sessionId="S" load={async () => ({ ...DATA, files: [], diff: '' })} onDraft={onDraft} />);
    await screen.findByText('Nothing uncommitted');
    expect(screen.queryByRole('button', { name: 'Ask Claude to commit' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Ask Claude to open a PR' })).toBeTruthy();
    r2.unmount();
    render(<GitChanges sessionId="S" load={async () => DATA} />);
    expect(await screen.findByText('main')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Ask Claude/ })).toBeNull();
  });
});
