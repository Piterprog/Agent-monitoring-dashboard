import { describe, it, expect } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('defaults', () => {
    const c = loadConfig({ HOME: '/h' });
    expect(c).toMatchObject({
      claudeDir: '/h/.claude',
      claudeJson: '/h/.claude.json',
      dataDir: './data',
      port: 7420,
      host: '127.0.0.1',
      pollMs: 1000,
      staleAfterMs: 600000,
    });
  });
  it('CLAUDE_CONFIG_DIR wins, AV_CLAUDE_DIR wins over both', () => {
    expect(loadConfig({ HOME: '/h', CLAUDE_CONFIG_DIR: '/x' }).claudeDir).toBe('/x');
    expect(loadConfig({ HOME: '/h', CLAUDE_CONFIG_DIR: '/x', AV_CLAUDE_DIR: '/claude' }).claudeDir).toBe('/claude');
  });
  it('AV_HOST/AV_PORT/AV_DATA_DIR/AV_CLAUDE_JSON override', () => {
    expect(loadConfig({ HOME: '/h', AV_HOST: '0.0.0.0', AV_PORT: '9000', AV_DATA_DIR: '/data', AV_CLAUDE_JSON: '/cj/claude.json' })).toMatchObject({
      host: '0.0.0.0', port: 9000, dataDir: '/data', claudeJson: '/cj/claude.json',
    });
  });
});
