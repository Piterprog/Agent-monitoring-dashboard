import type { WsMsg } from '@av/shared';

interface Sock { readyState: number; send(data: string): void; on(ev: 'close', cb: () => void): void }

export class Hub {
  private clients = new Set<Sock>();
  get size(): number { return this.clients.size; }

  add(s: Sock, hello?: WsMsg): void {
    this.clients.add(s);
    s.on('close', () => this.clients.delete(s));
    if (hello) this.send(s, hello);
  }

  broadcast(msg: WsMsg): void {
    const data = JSON.stringify(msg);
    for (const c of this.clients) if (c.readyState === 1) { try { c.send(data); } catch { this.clients.delete(c); } }
  }

  private send(s: Sock, msg: WsMsg): void { try { s.send(JSON.stringify(msg)); } catch { /* closed */ } }
}
