import { useState } from 'react';
import { copyText } from '../clipboard';

/** A small Copy button: "✓ Copied" only when it really copied; otherwise it says to select and copy by hand. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle');
  return (
    <button type="button" className={`btn tiny copy-${state}`} aria-label={label}
      onClick={() => { void copyText(text).then(ok => { setState(ok ? 'ok' : 'fail'); setTimeout(() => setState('idle'), 2500); }); }}>
      {state === 'ok' ? '✓ Copied' : state === 'fail' ? 'Select it and press Ctrl+C' : '⧉ Copy'}
    </button>
  );
}
