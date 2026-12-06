import { describe, it, expect } from 'vitest';
import { chatBadge, nextDoneUnseen } from './chatBadge';

const s = (id: string, status: string) => ({ id, status, agents: [{ id: 'main', status }] }) as never;

describe('chatBadge', () => {
  it('counts the chats running from the dashboard and the ones of them waiting for you', () => {
    expect(chatBadge(['A', 'B', 'C'], [s('A', 'running'), s('B', 'waiting'), s('C', 'running')], [])).toEqual({ running: 3, needs: 1, done: 0 });
  });
  it('a session waiting for you counts even when it does not run from the dashboard (the Needs you group of Chats)', () => {
    expect(chatBadge([], [s('T', 'waiting'), s('U', 'waiting'), s('V', 'running')], [])).toEqual({ running: 0, needs: 2, done: 0 });
  });
  it('nothing runs: nothing to show, except chats that finished while you were away', () => {
    expect(chatBadge([], [], ['X'])).toEqual({ running: 0, needs: 0, done: 1 });
  });
});

describe('nextDoneUnseen', () => {
  it('a chat that stops running while you are elsewhere is remembered until you open Chats', () => {
    expect(nextDoneUnseen(['A', 'B'], ['B'], false, [])).toEqual(['A']);
    expect(nextDoneUnseen(['B'], [], false, ['A'])).toEqual(['A', 'B']);
    expect(nextDoneUnseen([], [], true, ['A', 'B'])).toEqual([]);
  });
  it('on Chats nothing is kept: you saw it finish', () => {
    expect(nextDoneUnseen(['A'], [], true, [])).toEqual([]);
  });
  it('a chat that starts again is no longer "done"', () => {
    expect(nextDoneUnseen([], ['A'], false, ['A'])).toEqual([]);
  });
});
