import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ArchivedList } from './ArchivedList';

const rows = [
  { id: 'S1', name: 'Fix login', cwd: '/Users/u/work/app', branch: 'main', lastEventAt: Date.now() - 86_400_000, archivedAt: Date.now() - 3_600_000 },
  { id: 'S2', name: 'Old spike', cwd: '/Users/u/work/site', branch: '', lastEventAt: Date.now() - 2 * 86_400_000, archivedAt: Date.now() - 7_200_000 },
];

describe('ArchivedList', () => {
  it('lists archived sessions; Restore brings one back and tells the screen', async () => {
    const restore = vi.fn().mockResolvedValue(undefined), onRestored = vi.fn();
    render(<ArchivedList load={vi.fn().mockResolvedValue(rows)} restore={restore} onRestored={onRestored} />);
    expect(await screen.findByText('Fix login')).toBeInTheDocument();
    expect(screen.getByText('Old spike')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Restore Fix login' }));
    await waitFor(() => expect(restore).toHaveBeenCalledWith('S1'));
    await waitFor(() => expect(screen.queryByText('Fix login')).toBeNull());
    expect(onRestored).toHaveBeenCalledWith('S1');
  });
  it('nothing archived says so; a failed restore says why and keeps the row', async () => {
    const { unmount } = render(<ArchivedList load={vi.fn().mockResolvedValue([])} restore={vi.fn()} />);
    expect(await screen.findByText(/Nothing archived/)).toBeInTheDocument();
    unmount();
    render(<ArchivedList load={vi.fn().mockResolvedValue(rows)} restore={vi.fn().mockRejectedValue(new Error('404 not archived'))} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Restore Fix login' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/not archived/);
    expect(screen.getByText('Fix login')).toBeInTheDocument();
  });
});
