import { useEffect, useState } from 'react';
import { SCOPE_LABEL } from '../ccScopes';

/** Claude Code → MCP: the MCP servers in Claude Code's own config, by scope; add one or remove one through Claude Code's
 *  own `claude mcp add | remove` (run by the chat helper). Env variables and headers are shown by name only: their values
 *  never leave Claude Code's files, and what you type here goes straight to `claude mcp add`. */
export type McpScope = 'user' | 'local' | 'project';
export interface McpServer { name: string; scope: McpScope; type: 'stdio' | 'http' | 'sse'; command?: string; args?: string[]; url?: string; envKeys: string[]; headerKeys: string[]; approval?: 'on' | 'off' | 'ask' }
export interface McpAdd { scope: McpScope; cwd?: string; name: string; transport: 'stdio' | 'http' | 'sse'; command?: string; args?: string[]; url?: string; env?: { key: string; value: string }[]; headers?: { name: string; value: string }[] }
export interface McpApi {
  mcpList: (cwd?: string) => Promise<McpServer[]>;
  mcpAdd: (b: McpAdd) => Promise<void>;
  mcpRemove: (b: { scope: McpScope; name: string; cwd?: string }) => Promise<void>;
}

const SCOPE: Record<McpScope, [string, string]> = {
  user: [SCOPE_LABEL.user, 'In ~/.claude.json — every session on this computer'],
  local: [SCOPE_LABEL.local, 'In ~/.claude.json, for this folder only'],
  project: [SCOPE_LABEL.project, 'In the folder’s .mcp.json — commit it to share with your team'],
};
const APPROVAL = { on: 'approved', off: 'turned off', ask: 'asks at start' } as const;
const NAME_OK = /^[A-Za-z0-9][\w.-]{0,63}$/;

export function ClaudeMcp({ api, cwd }: { api: McpApi; cwd?: string }) {
  const [list, setList] = useState<McpServer[] | null>(null);
  const [err, setErr] = useState('');
  const [reload, setReload] = useState(0);
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    let live = true;
    setErr('');
    api.mcpList(cwd).then(l => { if (live) setList(l); }).catch(e => { if (live) { setErr(String((e as Error).message || e)); setList([]); } });
    return () => { live = false; };
  }, [api, cwd, reload]);

  const remove = async (s: McpServer) => {
    setBusy(`${s.scope}:${s.name}`); setErr(''); setNote('');
    try { await api.mcpRemove({ scope: s.scope, name: s.name, ...(s.scope !== 'user' && cwd ? { cwd } : {}) }); setConfirm(null); setNote(`Removed ${s.name}.`); setReload(n => n + 1); }
    catch (e) { setErr(String((e as Error).message || e)); } finally { setBusy(''); }
  };
  const scopes: McpScope[] = cwd ? ['user', 'local', 'project'] : ['user'];

  return (
    <div className="cmcp">
      <div className="cmcp-top">
        <small className="sub">The tools Claude can use in a session. Status, calls and errors per server are in <a href="#/extensions">Extensions</a>. New servers start in the next session.</small>
        <button type="button" className="btn pri" onClick={() => { setAdding(a => !a); setNote(''); }} aria-expanded={adding}>{adding ? 'Close' : '+ Add server'}</button>
      </div>
      {adding && <AddForm cwd={cwd} onAdd={async b => { await api.mcpAdd(b); setAdding(false); setNote(`Added ${b.name} — Claude Code uses it from its next session.`); setReload(n => n + 1); }} />}
      {err && <div className="ccfg-err" role="alert">{err}</div>}
      {note && <div className="ccfg-ok" role="status">✓ {note}</div>}
      {!list && <div className="card skel" style={{ height: 160 }} />}
      {list && scopes.map(sc => {
        const rows = list.filter(s => s.scope === sc);
        return <section key={sc} className="card cmcp-g" aria-label={SCOPE[sc][0]}>
          <h3>{SCOPE[sc][0]} <small>{SCOPE[sc][1]}</small></h3>
          {!rows.length ? <div className="sub">None.</div> : <ul>{rows.map(s => {
            const id = `${s.scope}:${s.name}`;
            return <li key={id} className="cmcp-row">
              <div className="cmcp-main"><b>{s.name}</b> <span className="cmcp-t">{s.type}</span>{s.approval && <span className={`cmcp-ap ${s.approval}`} title="Servers from a project's .mcp.json run only once you approve them in Claude Code">{APPROVAL[s.approval]}</span>}
                <div className="mono cmcp-cmd">{s.type === 'stdio' ? [s.command, ...(s.args ?? [])].join(' ') : s.url}</div>
                {(s.envKeys.length > 0 || s.headerKeys.length > 0) && <div className="cmcp-keys">{s.envKeys.map(k => <span key={`e${k}`} className="chip" title="An environment variable — its value stays in Claude Code’s config">{k}</span>)}{s.headerKeys.map(k => <span key={`h${k}`} className="chip" title="A header — its value stays in Claude Code’s config">{k}:</span>)}</div>}
              </div>
              {confirm === id
                ? <span className="cmcp-conf">Remove {s.name}? <button type="button" className="btn danger tiny" disabled={busy === id} onClick={() => void remove(s)}>{busy === id ? 'Removing…' : 'Remove'}</button> <button type="button" className="btn tiny" onClick={() => setConfirm(null)}>Keep</button></span>
                : <button type="button" className="btn tiny" aria-label={`Remove ${s.name}`} onClick={() => setConfirm(id)}>Remove</button>}
            </li>;
          })}</ul>}
        </section>;
      })}
      {!cwd && <small className="sub">Pick a project above to see its own servers.</small>}
    </div>
  );
}

function AddForm({ cwd, onAdd }: { cwd?: string; onAdd: (b: McpAdd) => Promise<void> }) {
  const [scope, setScope] = useState<McpScope>(cwd ? 'local' : 'user');
  const [name, setName] = useState('');
  const [transport, setTransport] = useState<'stdio' | 'http' | 'sse'>('stdio');
  const [command, setCommand] = useState('');
  const [args, setArgs] = useState('');
  const [url, setUrl] = useState('');
  const [pairs, setPairs] = useState<{ k: string; v: string }[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const stdio = transport === 'stdio';
  const urlOk = (() => { try { return /^https?:$/.test(new URL(url).protocol); } catch { return false; } })();
  const pairsOk = pairs.every(p => (stdio ? /^[A-Za-z_]\w*$/ : /^[A-Za-z0-9-]+$/).test(p.k) && !/[\n\r]/.test(p.v));
  const ok = NAME_OK.test(name) && (stdio ? command.trim() !== '' : urlOk) && pairsOk && (scope === 'user' || !!cwd);
  const submit = async () => {
    if (!ok) return;
    setBusy(true); setErr('');
    const kv = pairs.filter(p => p.k);
    try {
      await onAdd({ scope, ...(scope !== 'user' && cwd ? { cwd } : {}), name, transport,
        ...(stdio ? { command: command.trim(), args: args.split('\n').map(a => a.trim()).filter(Boolean), env: kv.map(p => ({ key: p.k, value: p.v })) } : { url: url.trim(), headers: kv.map(p => ({ name: p.k, value: p.v })) }) });
    } catch (e) { setErr(String((e as Error).message || e)); } finally { setBusy(false); }
  };
  return (
    <form className="card cmcp-add" aria-label="Add an MCP server" onSubmit={e => { e.preventDefault(); void submit(); }}>
      <div className="cmcp-grid">
        <label>Name <input value={name} onChange={e => setName(e.target.value)} placeholder="github" spellCheck={false} aria-invalid={name !== '' && !NAME_OK.test(name)} /></label>
        <label>Where <select value={scope} onChange={e => setScope(e.target.value as McpScope)}>
          <option value="user">{SCOPE_LABEL.user}</option>
          <option value="local" disabled={!cwd}>{SCOPE_LABEL.local}</option>
          <option value="project" disabled={!cwd}>{SCOPE_LABEL.project} (.mcp.json)</option></select></label>
        <label>Type <select value={transport} onChange={e => setTransport(e.target.value as 'stdio' | 'http' | 'sse')}><option value="stdio">Local command (stdio)</option><option value="http">Remote (HTTP)</option><option value="sse">Remote (SSE, older)</option></select></label>
      </div>
      {stdio ? <div className="cmcp-grid">
        <label>Command <input value={command} onChange={e => setCommand(e.target.value)} placeholder="npx" spellCheck={false} /></label>
        <label className="wide">Arguments <small className="sub">one per line</small><textarea rows={3} value={args} onChange={e => setArgs(e.target.value)} placeholder={'-y\n@modelcontextprotocol/server-github'} spellCheck={false} /></label>
      </div> : <label className="cmcp-url">URL <input value={url} onChange={e => setUrl(e.target.value)} placeholder="https://mcp.example.com/mcp" spellCheck={false} aria-invalid={url !== '' && !urlOk} /></label>}
      <div className="cmcp-pairs"><div className="sub">{stdio ? 'Environment variables' : 'Headers'} <small>— values go to Claude Code’s config and are never shown here again</small></div>
        {pairs.map((p, i) => <div key={i} className="cmcp-pair">
          <input aria-label={stdio ? 'Variable name' : 'Header name'} value={p.k} placeholder={stdio ? 'GITHUB_TOKEN' : 'Authorization'} spellCheck={false} onChange={e => setPairs(ps => ps.map((x, j) => (j === i ? { ...x, k: e.target.value } : x)))} />
          <input aria-label={stdio ? 'Variable value' : 'Header value'} type="password" autoComplete="off" value={p.v} onChange={e => setPairs(ps => ps.map((x, j) => (j === i ? { ...x, v: e.target.value } : x)))} />
          <button type="button" className="ccfg-x" aria-label="Remove this line" onClick={() => setPairs(ps => ps.filter((_, j) => j !== i))}>×</button></div>)}
        <button type="button" className="linkbtn" onClick={() => setPairs(ps => [...ps, { k: '', v: '' }])}>+ {stdio ? 'Variable' : 'Header'}</button></div>
      {err && <div className="ccfg-err" role="alert">{err}</div>}
      <div className="cmcp-foot"><small className="sub">Runs <code>claude mcp add</code> for you — Claude Code checks it and saves it.</small><button type="submit" className="btn pri" disabled={!ok || busy}>{busy ? 'Adding…' : 'Add server'}</button></div>
    </form>
  );
}
