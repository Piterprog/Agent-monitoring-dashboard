import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Md } from './Markdown';

describe('Md', () => {
  it('a file tree drawn with |-- (no real table) renders as text instead of crashing', () => {
    render(<Md text={'Layout:\n\n|-- src\n|-- test'} />);
    expect(screen.getByText(/\|-- src/)).toBeInTheDocument();
  });
  it('a real table still becomes a table', () => {
    render(<Md text={'| a | b |\n|---|---|\n| 1 | 2 |'} />);
    expect(screen.getByRole('table')).toBeInTheDocument();
  });
});
