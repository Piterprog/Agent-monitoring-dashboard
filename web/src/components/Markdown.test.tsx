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

describe('Md: a list right under a line of text', () => {
  it('the line stays a paragraph, the items become a list (no blank line needed)', () => {
    const { container } = render(<Md text={'**Checked:**\n- **Version:** 0.7.0\n- Chat works'} />);
    expect(container.querySelector('p')!.textContent).toBe('Checked:');
    expect([...container.querySelectorAll('li')].map(l => l.textContent)).toEqual(['Version: 0.7.0', 'Chat works']);
  });
});
