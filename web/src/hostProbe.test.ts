import { describe, it, expect, vi } from 'vitest';
import { probeName } from './hostProbe';

const res = (body: object, ok = true) => ({ ok, status: ok ? 200 : 403, json: async () => body }) as Response;

describe('probeName', () => {
  it('ok when the name answers with this dashboard instance and our nonce', async () => {
    const f = vi.fn(async (url: string) => url.startsWith('/') ? res({ instance: 'I1' }) : res({ instance: 'I1', probe: new URL(url).searchParams.get('probe') }));
    expect(await probeName('agents.localhost', '7420', f as never)).toEqual({ state: 'ok', url: 'http://agents.localhost:7420/' });
    expect(f.mock.calls[1][0]).toMatch(/^http:\/\/agents\.localhost:7420\/api\/health\?probe=/);
  });
  it('a name that is not a plain host name (or a port that is not a number) is never fetched nor linked', async () => {
    const f = vi.fn(async () => res({ instance: 'I1' }));
    for (const [name, port] of [['evil.com/x', '7420'], ['a"><img src=x>', '7420'], ['javascript:alert(1)', '7420'], ['agents.localhost', '74;20'], ['', '7420'], ['-x.test', '7420']])
      expect(await probeName(name, port, f as never)).toEqual({ state: 'unreachable', url: '' });
    expect(f).not.toHaveBeenCalled();
  });
  it('unreachable when the request fails (name does not resolve, or blocked)', async () => {
    const f = vi.fn(async (url: string) => { if (url.startsWith('/')) return res({ instance: 'I1' }); throw new TypeError('Failed to fetch'); });
    expect((await probeName('av.test', '7420', f as never)).state).toBe('unreachable');
  });
  it('other when something else answers on that name', async () => {
    const f = vi.fn(async (url: string) => url.startsWith('/') ? res({ instance: 'I1' }) : res({ instance: 'ZZ', probe: 'x' }));
    expect((await probeName('av.test', '7420', f as never)).state).toBe('other');
  });
});
