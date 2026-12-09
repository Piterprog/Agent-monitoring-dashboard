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
  it('a table whose top-left cell is empty labels its rows: the first cell of each row is a row header', () => {
    render(<Md text={'|  | Claude | Dashboard |\n|---|---|---|\n| Used | 51k | 52k |'} />);
    expect(screen.getAllByRole('columnheader').map(c => c.textContent)).toEqual(['', 'Claude', 'Dashboard']);
    expect(screen.getByRole('rowheader').textContent).toBe('Used');
    expect(screen.getAllByRole('cell').map(c => c.textContent)).toEqual(['51k', '52k']);
  });
  it('an ordinary table keeps plain cells', () => {
    render(<Md text={'| a | b |\n|---|---|\n| 1 | 2 |'} />);
    expect(screen.queryByRole('rowheader')).toBeNull();
  });
});

describe('Md: a list right under a line of text', () => {
  it('the line stays a paragraph, the items become a list (no blank line needed)', () => {
    const { container } = render(<Md text={'**Checked:**\n- **Version:** 0.7.0\n- Chat works'} />);
    expect(container.querySelector('p')!.textContent).toBe('Checked:');
    expect([...container.querySelectorAll('li')].map(l => l.textContent)).toEqual(['Version: 0.7.0', 'Chat works']);
  });
  it('a link opens in a new tab (http and https only); anything else stays text', () => {
    const { container } = render(<Md text={'See the [release on GitHub](https://github.com/o/r/releases) or [this](javascript:alert(1)).'} />);
    const a = container.querySelectorAll('a');
    expect(a).toHaveLength(1);
    expect(a[0]!.textContent).toBe('release on GitHub');
    expect(a[0]!.getAttribute('href')).toBe('https://github.com/o/r/releases');
    expect(a[0]!.getAttribute('target')).toBe('_blank');
    expect(a[0]!.getAttribute('rel')).toBe('noopener noreferrer');
    expect(container.textContent).toContain('[this](javascript:alert(1))');
  });
  it('code inside bold is code, not backticks', () => {
    const { container } = render(<Md text={'Try **`/resume`, `/context`** now'} />);
    const b = container.querySelector('b')!;
    expect([...b.querySelectorAll('code')].map(c => c.textContent)).toEqual(['/resume', '/context']);
    expect(b.textContent).toBe('/resume, /context');
  });
});

