import { describe, it, expect, vi } from 'vitest';
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import type { FileChange, FileChangesResponse } from '@av/shared';
import { FileChanges, parseDiff } from './FileChanges';

const summary: FileChangesResponse = {
  total: 4,
  files: [
    { path: '/Users/me/w/src/a.ts', edits: 3, failed: 1, added: 7, removed: 2, agents: ['main', 'Fix tests'], lastTs: Date.now() - 60_000 },
    { path: '/Users/me/w/README.md', edits: 1, failed: 0, added: 1, removed: 0, agents: ['main'], lastTs: Date.now() - 120_000 },
  ],
};
const ch = (o: Partial<FileChange>): FileChange => ({ callId: 'c', sessionId: 'S', agentId: 'main', agentLabel: 'main', ts: Date.now() - 60_000, path: '/Users/me/w/src/a.ts', tool: 'Edit', kind: 'edit', status: 'ok', added: 1, removed: 1, diff: '-a\n+b', ...o });

function fakeGet(changes: FileChange[]) {
  return vi.fn(async (url: string) => (url.includes('path=') ? { path: '/Users/me/w/src/a.ts', changes } : summary)) as never as <T>(url: string) => Promise<T>;
}

describe('parseDiff', () => {
  it('numbers lines from hunk headers and keeps labels', () => {
    const rows = parseDiff('@@ -10,2 +10,3 @@\n ctx\n-old\n+new\n+more\n@@ edit 2 of 2 @@\n-x\n+y');
    expect(rows[0]).toMatchObject({ t: 'hunk', text: '@@ -10,2 +10,3 @@' });
    expect(rows[1]).toMatchObject({ t: 'ctx', text: 'ctx', o: 10, n: 10 });
    expect(rows[2]).toMatchObject({ t: 'del', text: 'old', o: 11 });
    expect(rows[3]).toMatchObject({ t: 'add', text: 'new', n: 11 });
    expect(rows[4]).toMatchObject({ t: 'add', n: 12 });
    expect(rows[5]).toMatchObject({ t: 'hunk', text: 'edit 2 of 2' });
    expect(rows[6].o).toBeUndefined(); // no line numbers after a label hunk
  });
});

describe('FileChanges', () => {
  it('collapsed: shows the count and totals; open: the list of files', async () => {
    render(<FileChanges sessionId="S" get={fakeGet([])} />);
    const head = await screen.findByRole('button', { name: /Files changed \(2\)/ });
    expect(head).toHaveAttribute('aria-expanded', 'false');
    expect(head.textContent).toContain('+8');
    expect(head.textContent).toContain('−2');
    fireEvent.click(head);
    expect(screen.getByText('a.ts')).toBeInTheDocument();
    expect(screen.getByText('~/w/src/')).toBeInTheDocument();
    expect(screen.getByText(/3 edits/)).toBeInTheDocument();
    expect(screen.getByText(/1 failed/)).toBeInTheDocument();
    expect(screen.getByText(/main, Fix tests/)).toBeInTheDocument();
  });

  it('nothing changed: nothing is shown', async () => {
    const get = vi.fn(async () => ({ files: [], total: 0 })) as never as <T>(url: string) => Promise<T>;
    const { container } = render(<FileChanges sessionId="S" get={get} />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it('a file expands to its diffs in order; failed and denied ones are muted with the reason', async () => {
    const get = fakeGet([
      ch({ callId: '1', diff: '@@ -3,1 +3,1 @@\n-old line\n+new line' }),
      ch({ callId: '2', status: 'denied', reason: "The user doesn't want to proceed", agentLabel: 'Fix tests' }),
      ch({ callId: '3', status: 'failed', reason: 'File has been modified since read', truncated: true }),
    ]);
    render(<FileChanges sessionId="S" get={get} defaultOpen />);
    fireEvent.click(await screen.findByRole('button', { name: /a\.ts/ }));
    await screen.findByText('new line');
    expect((get as unknown as { mock: { calls: string[][] } }).mock.calls.some(c => c[0] === '/api/sessions/S/files?path=%2FUsers%2Fme%2Fw%2Fsrc%2Fa.ts')).toBe(true);
    expect(screen.getByText('new line').closest('.fd-row')).toHaveClass('add');
    expect(screen.getByText('old line').closest('.fd-row')).toHaveClass('del');
    const row = screen.getByRole('row', { name: /new line/ }); // a table row holds cells; the sign is read as a word
    expect(within(row).getAllByRole('cell').map(c => c.getAttribute('aria-label') ?? c.textContent)).toEqual(['added', 'new line']);
    const items = document.querySelectorAll('.fc-change');
    expect(items).toHaveLength(3);
    expect(items[1]).toHaveClass('muted');
    expect(items[1].textContent).toContain("doesn't want to proceed");
    expect(items[1].textContent).toMatch(/Denied/);
    expect(items[2].textContent).toMatch(/Failed/);
    expect(items[2].textContent).toMatch(/cut at 20 KB/);
    expect(screen.getByRole('button', { name: /Copy path/ })).toBeInTheDocument();
  });

  it('many files and many changes are collapsed behind "show more"', async () => {
    const files = Array.from({ length: 120 }, (_, i) => ({ path: `/w/f${i}.ts`, edits: 1, failed: 0, added: 1, removed: 0, agents: ['main'], lastTs: 1000 - i }));
    const changes = Array.from({ length: 500 }, (_, i) => ch({ callId: String(i), path: '/w/f0.ts', diff: `+line ${i}` }));
    const get = vi.fn(async (url: string) => (url.includes('path=') ? { path: '/w/f0.ts', changes } : { files, total: 620 })) as never as <T>(url: string) => Promise<T>;
    render(<FileChanges sessionId="S" get={get} defaultOpen />);
    await screen.findByText('f0.ts');
    expect(document.querySelectorAll('.fc-file').length).toBeLessThanOrEqual(50);
    fireEvent.click(screen.getByRole('button', { name: /Show all 120 files/ }));
    expect(document.querySelectorAll('.fc-file')).toHaveLength(120);
    fireEvent.click(screen.getByRole('button', { name: /f0\.ts/ }));
    await screen.findByText('line 0');
    expect(document.querySelectorAll('.fc-change').length).toBeLessThanOrEqual(20);
    fireEvent.click(screen.getByRole('button', { name: /Show 20 more/ }));
    expect(document.querySelectorAll('.fc-change')).toHaveLength(40);
  }, 15_000);

  it('a sub-agent panel asks only for that agent', async () => {
    const get = fakeGet([]);
    render(<FileChanges sessionId="S" agentId="A1" get={get} />);
    await screen.findByRole('button', { name: /Files changed/ });
    expect((get as unknown as { mock: { calls: string[][] } }).mock.calls[0][0]).toBe('/api/sessions/S/files?agent=A1');
  });
});
