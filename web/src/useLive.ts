import { useEffect, useRef, useState } from 'react';
import type { AvEvent, LiveSnapshot, WsMsg } from '@av/shared';

export function mergeEvents(a: AvEvent[], b: AvEvent[], max = 500): AvEvent[] {
  const seen = new Set<string>(); const out: AvEvent[] = [];
  for (const e of [...a, ...b]) if (!seen.has(e.id)) { seen.add(e.id); out.push(e); }
  return out.sort((x, y) => y.ts - x.ts).slice(0, max);
}

export function useLive() {
  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const [events, setEvents] = useState<AvEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const retry = useRef(500);

  useEffect(() => {
    let ws: WebSocket | null = null; let stop = false; let t: ReturnType<typeof setTimeout>;
    const connect = () => {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      ws.onopen = () => { setConnected(true); retry.current = 500; if (opened) backfill(); opened = true; };
      ws.onmessage = m => {
        let msg: WsMsg;
        try { msg = JSON.parse(m.data) as WsMsg; } catch { return; } // one bad frame never stops the feed
        if (msg.type === 'snapshot') setSnapshot(msg.data);
        else setEvents(prev => mergeEvents(msg.data, prev));
      };
      ws.onclose = () => { setConnected(false); if (!stop) { t = setTimeout(connect, retry.current); retry.current = Math.min(retry.current * 2, 10_000); } };
    };
    // the recent events: on start, and again after every reconnect (what happened while the connection was down)
    const backfill = () => void fetch('/api/events?limit=200').then(r => (r.ok ? r.json() : [])).then((h: AvEvent[]) => { if (!stop && Array.isArray(h)) setEvents(prev => mergeEvents(prev, h)); }).catch(() => {});
    let opened = false;
    backfill();
    connect();
    return () => { stop = true; clearTimeout(t); ws?.close(); };
  }, []);

  return { snapshot, events, connected };
}
