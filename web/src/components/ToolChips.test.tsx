import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ToolChips, prettyMcp, prettySkill } from './ToolChips';
import { ToolIcon, currentOf, describe as describeTool } from './ToolIcon';

describe('ToolChips / ToolIcon', () => {
  it('shows up to 3 chips and a +N with the rest in the tooltip', () => {
    render(<ToolChips skills={['dataviz', 'pdf']} mcp={['jenkins', 'acme-logs']} max={3} />);
    expect(screen.getByLabelText('Skill dataviz')).toBeInTheDocument();
    expect(screen.getByLabelText('MCP jenkins')).toBeInTheDocument();
    expect(screen.getByText('+1')).toHaveAttribute('title', 'MCP acme-logs');
  });
  it('current tool description for MCP includes server and tool', () => {
    expect(describeTool(currentOf('mcp__jenkins__getBuildLog'))).toBe('MCP · jenkins · Get build log');
    expect(describeTool(currentOf('Skill', 'superpowers:systematic-debugging'))).toBe('Skill · superpowers · systematic-debugging');
    render(<ToolIcon tool="Bash" target="npm test" />);
    expect(screen.getByLabelText('Bash · npm test')).toBeInTheDocument();
  });
  it('MCP labels and tooltips use the human name too (the raw id stays in the tooltip)', () => {
    render(<ToolChips mcp={['plugin_atlassian_atlassian']} />);
    const chip = screen.getByLabelText('MCP Atlassian');
    expect(chip.getAttribute('title')).toContain('plugin_atlassian_atlassian');
    expect(describeTool(currentOf('mcp__claude_ai_Google_Drive__search'))).toBe('MCP · Google Drive (claude.ai) · Search');
  });
  it('ToolIcon can be made non-focusable (inside a clickable card)', () => {
    const { container } = render(<ToolIcon tool="Bash" target="ls" focusable={false} />);
    expect(container.querySelector('[tabindex]')).toBeNull();
    render(<ToolIcon tool="Read" target="a.ts" />);
    expect(screen.getByLabelText('Read · a.ts').getAttribute('tabindex')).toBe('0');
  });
  it('skill names: plugin:skill → skill when they match, otherwise plugin · skill', () => {
    expect(prettySkill('frontend-design:frontend-design')).toBe('frontend-design');
    expect(prettySkill('superpowers:brainstorming')).toBe('superpowers · brainstorming');
    expect(prettySkill('dataviz')).toBe('dataviz');
    render(<ToolChips skills={['frontend-design:frontend-design']} full />);
    expect(screen.getByLabelText('Skill frontend-design').textContent).toBe('✦ frontend-design');
  });
  it('two skills with the same short name show as plugin · skill, so they never look like a duplicate', () => {
    render(<ToolChips skills={['design:design-critique', 'design-skills:design-critique', 'superpowers:brainstorming']} />);
    expect(screen.getByText(/design · design-critique/)).toBeTruthy();
    expect(screen.getByText(/design-skills · design-critique/)).toBeTruthy();
    expect(screen.getByText(/^✦ brainstorming$/)).toBeTruthy(); // a unique one keeps the short name
  });
  it('a plugin whose MCP server repeats its own name (minus -mcp) shows the name once', () => {
    expect(prettyMcp('plugin_chrome-devtools-mcp_chrome-devtools')).toBe('Chrome-devtools');
    expect(prettyMcp('plugin_design_figma')).toBe('Figma (design)');
  });
  it('MCP servers get human names', () => {
    expect(prettyMcp('plugin_atlassian_atlassian')).toBe('Atlassian');
    expect(prettyMcp('plugin_design_figma')).toBe('Figma (design)');
    expect(prettyMcp('claude_ai_Atlassian')).toBe('Atlassian (claude.ai)');
    expect(prettyMcp('claude_ai_Google_Drive')).toBe('Google Drive (claude.ai)');
    expect(prettyMcp('claude-in-chrome')).toBe('claude-in-chrome');
    expect(prettyMcp('jenkins')).toBe('jenkins');
  });
  it('max={Infinity}: everything is shown, nothing hidden behind +N', () => {
    render(<ToolChips skills={['dataviz', 'superpowers:systematic-debugging']} mcp={['jenkins', 'plugin_atlassian_atlassian', 'claude-in-chrome']} max={Infinity} />);
    expect(screen.queryByText(/^\+\d/)).toBeNull();
    expect(screen.getByText(/Atlassian/)).toBeInTheDocument();
    expect(screen.getByText(/systematic-debugging/)).toBeInTheDocument();
  });
  it('a hand-back is described as "Handed back", never with its report text', () => {
    expect(describeTool(currentOf('SubagentHandback', '## Final report: all good'))).toBe('Handed back');
  });
});

describe('ToolChips — one chip per tool', () => {
  it('a skill and an MCP server with the same name show once, as the MCP chip whose tooltip mentions the skill', () => {
    const { container } = render(<ToolChips skills={['frontend-design', 'claude-in-chrome']} mcp={['claude-in-chrome']} />);
    const chips = [...container.querySelectorAll('.tchip')];
    expect(chips.map(c => c.textContent)).toEqual(['✦ frontend-design', '⏚ claude-in-chrome']);
    expect(chips[1].getAttribute('title')).toMatch(/also used as a skill/);
  });
});
