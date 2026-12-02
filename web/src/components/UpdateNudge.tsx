import { useState } from 'react';
import type { UpdateStatus } from '@av/shared';

const KEY = 'av-update-nudged';

/** A newer release, said in the dashboard itself (no browser permission needed): once per version, until "Later". */
export function UpdateNudge({ status, onOpen }: { status: UpdateStatus | null; onOpen: () => void }) {
  const v = status?.available ? status.latest?.version ?? null : null;
  const [later, setLater] = useState<string | null>(() => { try { return localStorage.getItem(KEY); } catch { return null; } });
  if (!v || later === v) return null;
  const dismiss = () => { setLater(v); try { localStorage.setItem(KEY, v); } catch { /* ignore */ } };
  return (
    <div className="banner nudge updnudge" role="status">
      ⬆ Agent Monitor v{v} is available (you have v{status!.installed}).
      <button className="btn pri" onClick={onOpen}>See what’s new</button>
      <button className="btn" onClick={dismiss}>Later</button>
    </div>
  );
}
