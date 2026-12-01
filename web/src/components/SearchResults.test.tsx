import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { SearchResults, safeSnippet, groupBySession, fetchSearch, type SearchHit, type SearchPage } from './SearchResults';

const NOW = Date.now();
const hit = (p: Partial<SearchHit> & { eventId: string }): SearchHit => ({ sessionId: 'S1', eventSessionId: p.sessionId ?? 'S1', sessionName: 'Fix nginx', agentId: 'main', kind: 'narration', ts: NOW - 1000, snippet: 'reload <mark>nginx</mark>', score: -1, ...p });
const page = (hits: SearchHit[], more = false): SearchPage => ({ hits, more, ...(more ? { next: { before: hits[hits.length - 1]!.ts, beforeId: hits[hits.length - 1]!.eventId! } } : {}), terms: ['nginx'], indexing: false, tookMs: 1 });

describe('safeSnippet', () => {
  it('keeps <mark> and escapes any other tag', () => {
    expect(safeSnippet('a <mark>b</mark> &lt;c&gt;')).toBe('a <mark>b</mark> &lt;c&gt;');
    expect(safeSnippet('<img src=x onerror=alert(1)><mark>ok</mark></b>')).toBe('&lt;img src=x onerror=alert(1)><mark>ok</mark>&lt;/b>');
  });
});

describe('groupBySession', () => {
  it('groups hits by conversation in order of each one\'s newest hit', () => {
    const g = groupBySession([hit({ eventId: 'a', sessionId: 'S2', ts: 9 }), hit({ eventId: 'b', ts: 8 }), hit({ eventId: 'c', sessionId: 'S2', ts: 7 })]);
    expect(g.map(x => [x.sessionId, x.hits.map(h => h.eventId)])).toEqual([['S2', ['a', 'c']], ['S1', ['b']]]);
  });
});

describe('fetchSearch', () => {
  it('calls /api/search with the query, limit, order and cursor', async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => new Response(JSON.stringify(page([])), { status: 200 }));
    vi.stubGlobal('fetch', f);
    const ac = new AbortController();
    await fetchSearch({ q: 'a b', limit: 8, order: 'recent', before: 5, beforeId: 'x' }, ac.signal);
    expect(f.mock.calls[0]![0]).toBe('/api/search?q=a+b&limit=8&order=recent&before=5&beforeId=x');
    expect(f.mock.calls[0]![1]!.signal).toBe(ac.signal);
    vi.unstubAllGlobals();
  });
  it('throws the server error message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'query too long' }), { status: 400 })));
    await expect(fetchSearch({ q: 'x' }, new AbortController().signal)).rejects.toThrow('query too long');
    vi.unstubAllGlobals();
  });
});

describe('SearchResults', () => {
  it('lists hits grouped by session, newest first, with highlighted snippets, and loads more', async () => {
    const search = vi.fn()
      .mockResolvedValueOnce(page([hit({ eventId: 'e1', ts: NOW - 1000 }), hit({ eventId: 'e2', sessionId: 'S2', sessionName: 'Docs pass', ts: NOW - 2000 })], true))
      .mockResolvedValueOnce(page([hit({ eventId: 'e3', ts: NOW - 3000, kind: 'tool_call', tool: 'Bash', snippet: '<mark>nginx</mark> -t' })]));
    render(<SearchResults query="nginx" onClose={() => {}} onOpen={() => {}} search={search} />);
    expect(screen.getByRole('dialog', { name: /search conversations/i })).toHaveAttribute('aria-modal', 'true');
    await screen.findByText('Docs pass');
    expect(search.mock.calls[0]![0]).toMatchObject({ q: 'nginx', order: 'recent' });
    expect(document.querySelectorAll('.sr-group')).toHaveLength(2);
    expect(document.querySelector('.sr-hit mark')!.textContent).toBe('nginx');
    fireEvent.click(screen.getByRole('button', { name: /load more/i }));
    await waitFor(() => expect(search).toHaveBeenCalledTimes(2));
    expect(search.mock.calls[1]![0]).toMatchObject({ q: 'nginx', order: 'recent', before: NOW - 2000, beforeId: 'e2' });
    await waitFor(() => expect(document.querySelectorAll('.sr-hit')).toHaveLength(3));
    // the later hit of S1 joins S1's group, which stays first
    const groups = [...document.querySelectorAll('.sr-group')];
    expect(groups[0]!.querySelectorAll('.sr-hit')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /load more/i })).toBeNull();
  });

  it('clicking a hit opens it', async () => {
    const onOpen = vi.fn();
    const h = hit({ eventId: 'e1' });
    render(<SearchResults query="nginx" onClose={() => {}} onOpen={onOpen} search={vi.fn().mockResolvedValue(page([h]))} />);
    fireEvent.click(await screen.findByRole('button', { name: /reload nginx/i }));
    expect(onOpen).toHaveBeenCalledWith(h);
  });

  it('refining the query searches again (debounced) and drops stale answers', async () => {
    vi.useFakeTimers();
    try {
      const search = vi.fn(async (p: { q: string }) => page([hit({ eventId: p.q, snippet: `<mark>${p.q}</mark>` })]));
      render(<SearchResults query="nginx" onClose={() => {}} onOpen={() => {}} search={search} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(search).toHaveBeenCalledTimes(1);
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'kafka' } });
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(search).toHaveBeenCalledTimes(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(search).toHaveBeenCalledTimes(2);
      expect(search.mock.calls[1]![0]).toMatchObject({ q: 'kafka' });
      expect(document.querySelector('.sr-hit mark')!.textContent).toBe('kafka');
    } finally { vi.useRealTimers(); }
  });

  it('says when nothing matches, and shows server errors', async () => {
    const { unmount } = render(<SearchResults query="zzz" onClose={() => {}} onOpen={() => {}} search={vi.fn().mockResolvedValue(page([]))} />);
    expect(await screen.findByText(/no conversation mentions/i)).toBeInTheDocument();
    unmount();
    render(<SearchResults query="zzz" onClose={() => {}} onOpen={() => {}} search={vi.fn().mockRejectedValue(new Error('query too long'))} />);
    expect(await screen.findByText(/query too long/i)).toBeInTheDocument();
  });

  it('Esc closes', async () => {
    const onClose = vi.fn();
    render(<SearchResults query="nginx" onClose={onClose} onOpen={() => {}} search={vi.fn().mockResolvedValue(page([]))} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});
