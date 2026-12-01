import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { IndexProgress, indexLine } from './IndexProgress';

const idx = (o: Partial<{ running: boolean; done: number; total: number; bytesDone: number; bytesTotal: number }>) => ({ index: { running: true, done: 0, total: 0, bytesDone: 0, bytesTotal: 0, ...o } });
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

beforeEach(() => { vi.useFakeTimers(); try { localStorage.clear(); } catch { /* ignore */ } });
afterEach(() => { vi.useRealTimers(); });

describe('indexLine', () => {
  it('percent by bytes, files with thousands separators', () => {
    expect(indexLine({ running: true, done: 1204, total: 3250, bytesDone: 37, bytesTotal: 100 })).toBe('Indexing your Claude Code history… 37% (1,204 of 3,250 files)');
    expect(indexLine({ running: true, done: 0, total: 1, bytesDone: 0, bytesTotal: 0 })).toBe('Indexing your Claude Code history… 0% (0 of 1 files)');
    expect(indexLine({ running: true, done: 1, total: 1, bytesDone: 99.6, bytesTotal: 100 })).toContain('99%');
  });
});

describe('IndexProgress', () => {
  it('shows a slim bar while indexing, polls every 2 s and goes away when done', async () => {
    const get = vi.fn()
      .mockResolvedValueOnce(idx({ done: 10, total: 100, bytesDone: 20, bytesTotal: 100 }))
      .mockResolvedValueOnce(idx({ done: 60, total: 100, bytesDone: 70, bytesTotal: 100 }))
      .mockResolvedValue(idx({ running: false, done: 100, total: 100, bytesDone: 100, bytesTotal: 100 }));
    render(<IndexProgress get={get} />);
    await flush();
    expect(screen.getByRole('status').textContent).toContain('20% (10 of 100 files)');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '20');
    await act(async () => { vi.advanceTimersByTime(2000); });
    await flush();
    expect(screen.getByRole('status').textContent).toContain('70% (60 of 100 files)');
    await act(async () => { vi.advanceTimersByTime(2000); });
    await flush();
    expect(screen.queryByRole('progressbar')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(10_000); });
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('renders nothing and does not poll when no index is running (or the server is older)', async () => {
    const get = vi.fn().mockResolvedValue({ claudeDirOk: true });
    const { container } = render(<IndexProgress get={get} />);
    await flush();
    await act(async () => { vi.advanceTimersByTime(10_000); });
    expect(container.innerHTML).toBe('');
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('opened before the first index has started (the server is still starting): it keeps asking, then shows the bar', async () => {
    const get = vi.fn()
      .mockResolvedValueOnce(idx({ running: false }))
      .mockResolvedValueOnce(idx({ running: true, done: 1, total: 50, bytesDone: 10, bytesTotal: 100 }))
      .mockResolvedValue(idx({ running: false, done: 50, total: 50, bytesDone: 100, bytesTotal: 100 }));
    render(<IndexProgress get={get} />);
    await flush();
    expect(screen.queryByRole('progressbar')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(2000); });
    await flush();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '10');
  });

  it('an index that never starts (no transcripts at all) is not asked about forever', async () => {
    const get = vi.fn().mockResolvedValue(idx({ running: false }));
    render(<IndexProgress get={get} />);
    for (let i = 0; i < 40; i++) { await act(async () => { vi.advanceTimersByTime(2000); }); await flush(); }
    expect(get.mock.calls.length).toBeLessThanOrEqual(16);
  });

  it('a failed request keeps polling quietly', async () => {
    const get = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(idx({ running: false }));
    const { container } = render(<IndexProgress get={get} />);
    await flush();
    await act(async () => { vi.advanceTimersByTime(2000); });
    await flush();
    expect(get).toHaveBeenCalledTimes(2);
    expect(container.innerHTML).toBe('');
  });

  it('format warning: a small notice that can be dismissed and stays dismissed', async () => {
    const health = { ingest: { formatWarning: true, unknownTypes: { 'new-line': 40 } }, index: { running: false, done: 0, total: 0, bytesDone: 0, bytesTotal: 0 } };
    const get = vi.fn().mockResolvedValue(health);
    const { unmount } = render(<IndexProgress get={get} />);
    await flush();
    expect(screen.getByRole('status').textContent).toContain('Some transcript lines were not recognised — a newer Claude Code format? Numbers may be incomplete.');
    fireEvent.click(screen.getByRole('button', { name: /dismiss/i }));
    expect(screen.queryByText(/not recognised/)).toBeNull();
    unmount();
    render(<IndexProgress get={get} />);
    await flush();
    expect(screen.queryByText(/not recognised/)).toBeNull();
  });

  it('a different set of unknown line types shows the notice again', async () => {
    try { localStorage.setItem('av-format-warning', 'old-type'); } catch { /* ignore */ }
    const get = vi.fn().mockResolvedValue({ ingest: { formatWarning: true, unknownTypes: { 'new-line': 40 } } });
    render(<IndexProgress get={get} />);
    await flush();
    expect(screen.getByText(/not recognised/)).toBeInTheDocument();
  });

  it('styles live in their own file, imported by the component', () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), 'src/components/IndexProgress.tsx'), 'utf8');
    expect(src).toContain("import '../styles/index-progress.css'");
    expect(fs.existsSync(path.resolve(process.cwd(), 'src/styles/index-progress.css'))).toBe(true);
  });
});
