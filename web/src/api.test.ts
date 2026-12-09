import { describe, it, expect, vi, afterEach } from 'vitest';
import { api, HttpError } from './api';

afterEach(() => vi.unstubAllGlobals());
const answer = (status: number, body: string) => vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })));

describe('api errors', () => {
  it('a refusal reads as the server\'s reason, not "400 {\\"error\\":…}"; the status stays on the error', async () => {
    answer(400, '{"error":"too many folders"}');
    const e = await api.removeSession('x').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(HttpError);
    expect((e as HttpError).message).toBe('too many folders');
    expect((e as HttpError).status).toBe(400);
  });
  it('a body that is not JSON (a proxy page) says the status in words', async () => {
    answer(502, '<html>Bad gateway</html>');
    const e = await api.removeSession('x').catch((x: unknown) => x) as HttpError;
    expect(e.message).toBe('HTTP 502');
    expect(e.status).toBe(502);
  });
});
