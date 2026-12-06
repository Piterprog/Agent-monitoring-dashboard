import { describe, it, expect } from 'vitest';
import { buildHttp } from '../src/api/http.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { LiveState } from '../src/live/liveState.js';
import { Hub } from '../src/api/ws.js';
import { loadConfig } from '../src/config.js';

const H = { origin: 'http://localhost:7420', 'content-type': 'application/json' };

async function setup() {
  const repo = new Repo(openDb(':memory:'));
  const app = await buildHttp(loadConfig({ HOME: '/nowhere' }), { repo, live: new LiveState(600_000), hub: new Hub(), now: () => 1000 });
  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT', url: string, body?: unknown) =>
    app.inject({ method, url, headers: body === undefined ? { origin: H.origin } : H, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  return { app, repo, call };
}

describe('chat folders (the Chats screen)', () => {
  it('starts empty', async () => {
    const { call } = await setup();
    expect((await call('GET', '/api/chat-folders')).json()).toEqual({ folders: [], items: {} });
  });

  it('a folder has a name and a color; the list keeps the order they were made in', async () => {
    const { call } = await setup();
    const a = (await call('POST', '/api/chat-folders', { name: '  Release  ', color: 'green' })).json();
    expect(a).toEqual({ id: expect.any(String), name: 'Release', color: 'green' });
    await call('POST', '/api/chat-folders', { name: 'Bugs', color: 'red' });
    expect((await call('GET', '/api/chat-folders')).json().folders.map((f: { name: string }) => f.name)).toEqual(['Release', 'Bugs']);
  });

  it('refuses an empty or long name and a color outside the palette', async () => {
    const { call } = await setup();
    expect((await call('POST', '/api/chat-folders', { name: ' ', color: 'red' })).statusCode).toBe(400);
    expect((await call('POST', '/api/chat-folders', { name: 'x'.repeat(41), color: 'red' })).statusCode).toBe(400);
    expect((await call('POST', '/api/chat-folders', { name: 'Ok', color: '#ff0000' })).statusCode).toBe(400);
  });

  it('rename and recolor', async () => {
    const { call } = await setup();
    const { id } = (await call('POST', '/api/chat-folders', { name: 'A', color: 'blue' })).json();
    expect((await call('PATCH', `/api/chat-folders/${id}`, { name: 'B' })).json()).toEqual({ id, name: 'B', color: 'blue' });
    expect((await call('PATCH', `/api/chat-folders/${id}`, { color: 'purple' })).json().color).toBe('purple');
    expect((await call('PATCH', '/api/chat-folders/nope', { name: 'C' })).statusCode).toBe(404);
    expect((await call('PATCH', `/api/chat-folders/${id}`, { color: 'nope' })).statusCode).toBe(400);
  });

  it('a session goes into a folder, moves to another, and back out', async () => {
    const { call } = await setup();
    const a = (await call('POST', '/api/chat-folders', { name: 'A', color: 'blue' })).json();
    const b = (await call('POST', '/api/chat-folders', { name: 'B', color: 'teal' })).json();
    expect((await call('PUT', '/api/chat-folders/items/s1', { folderId: a.id })).statusCode).toBe(200);
    expect((await call('GET', '/api/chat-folders')).json().items).toEqual({ s1: a.id });
    await call('PUT', '/api/chat-folders/items/s1', { folderId: b.id });
    expect((await call('GET', '/api/chat-folders')).json().items).toEqual({ s1: b.id });
    await call('PUT', '/api/chat-folders/items/s1', { folderId: null });
    expect((await call('GET', '/api/chat-folders')).json().items).toEqual({});
    expect((await call('PUT', '/api/chat-folders/items/s1', { folderId: 'nope' })).statusCode).toBe(404);
  });

  it('deleting a folder sends its sessions back to their projects (the sessions stay)', async () => {
    const { call } = await setup();
    const a = (await call('POST', '/api/chat-folders', { name: 'A', color: 'blue' })).json();
    await call('PUT', '/api/chat-folders/items/s1', { folderId: a.id });
    expect((await call('DELETE', `/api/chat-folders/${a.id}`)).statusCode).toBe(200);
    expect((await call('GET', '/api/chat-folders')).json()).toEqual({ folders: [], items: {} });
  });

  it('needs the dashboard origin to change anything (CSRF guard)', async () => {
    const { app } = await setup();
    const r = await app.inject({ method: 'POST', url: '/api/chat-folders', headers: { origin: 'http://evil.example', 'content-type': 'application/json' }, payload: JSON.stringify({ name: 'A', color: 'red' }) });
    expect(r.statusCode).toBe(403);
  });
  it('a project (a folder on disk) can have a color too; null takes it away', async () => {
    const { call } = await setup();
    expect((await call('PUT', '/api/chat-folders/project-color', { cwd: '/w/app', color: 'teal' })).statusCode).toBe(200);
    expect((await call('GET', '/api/chat-folders')).json().projects).toEqual({ '/w/app': 'teal' });
    expect((await call('PUT', '/api/chat-folders/project-color', { cwd: '/w/app', color: 'pink' })).statusCode).toBe(200);
    expect((await call('GET', '/api/chat-folders')).json().projects).toEqual({ '/w/app': 'pink' });
    expect((await call('PUT', '/api/chat-folders/project-color', { cwd: '/w/app', color: null })).statusCode).toBe(200);
    expect((await call('GET', '/api/chat-folders')).json()).toEqual({ folders: [], items: {} });
    expect((await call('PUT', '/api/chat-folders/project-color', { cwd: '/w/app', color: 'nope' })).statusCode).toBe(400);
    expect((await call('PUT', '/api/chat-folders/project-color', { cwd: 'relative', color: 'red' })).statusCode).toBe(400);
    expect((await call('PUT', '/api/chat-folders/project-color', { cwd: '/' + 'x'.repeat(2000), color: 'red' })).statusCode).toBe(400);
  });
});
