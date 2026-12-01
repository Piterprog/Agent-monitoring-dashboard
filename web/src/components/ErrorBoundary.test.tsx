import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ErrorBoundary } from './ErrorBoundary';

const Boom = () => { throw new Error('bad answer'); };
describe('ErrorBoundary', () => {
  it('keeps the rest of the page alive and offers a reload', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<div><p>header still here</p><ErrorBoundary label="panel"><Boom /></ErrorBoundary></div>);
    expect(screen.getByText('header still here')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload panel' })).toBeInTheDocument();
  });
});
