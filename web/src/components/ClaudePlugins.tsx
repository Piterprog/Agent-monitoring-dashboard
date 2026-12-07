import { useEffect, useMemo, useState } from 'react';

/** Claude Code → Plugins: what is installed (turn on / off, update, uninstall), the plugins your marketplaces offer (install
 *  for you, one project or one project only for you), and the marketplaces — all through Claude Code's own `claude plugin`.
 *  A plugin that installs by running a command shows that command first; it runs only after you read it and say so. */
export type PluginScope = 'user' | 'project' | 'local';
export interface InstalledPlugin { id: string; version: string; scope: PluginScope; enabled: boolean; projectEnabled?: boolean; mcpServers: string[] }
export interface AvailablePlugin { id: string; name: string; description: string; marketplace: string; installs?: number }
export interface PluginData { installed: InstalledPlugin[]; available: AvailablePlugin[]; marketplaces: { name: string; source: string }[] }
export type PluginActionResult = { ok: true } | { needsAccept: { command: string; sha256: string } };
export interface PluginsApi {
  pluginList: (cwd?: string) => Promise<PluginData>;
  pluginAction: (b: { action: 'install' | 'uninstall' | 'enable' | 'disable' | 'update'; id: string; scope: PluginScope; cwd?: string; acceptCommand?: string }) => Promise<PluginActionResult>;
  marketplaceAction: (b: { action: 'add' | 'update' | 'remove'; source?: string; name?: string }) => Promise<void>;
}

const SCOPE_NAME: Record<PluginScope, string> = { user: 'You', project: 'Project · shared', local: 'Project · only you' };
const PAGE = 40;
/** a chat helper from before plugins answers "not found": say what to do instead of showing it raw */
const why = (e: unknown) => { const m = String((e as Error)?.message || e); return /^(not found|HTTP 404)$/i.test(m.trim()) ? 'The chat helper is too old for plugins — restart it (sh helper/bridge.sh) and open this again.' : m; };

export function ClaudePlugins({ api, cwd }: { api: PluginsApi; cwd?: string }) {
  const [data, setData] = useState<PluginData | null>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [reload, setReload] = useState(0);
  const [q, setQ] = useState('');
  const [market, setMarket] = useState('');
  const [more, setMore] = useState(PAGE);
  const [confirm, setConfirm] = useState('');
  const [accept, setAccept] = useState<{ id: string; scope: PluginScope; action: 'install' | 'update'; command: string; sha256: string } | null>(null);
  const [scopeFor, setScopeFor] = useState<PluginScope>('user');
  const [source, setSource] = useState('');

  useEffect(() => {
    let live = true;
    setErr('');
    api.pluginList(cwd).then(d => { if (live) setData(d); }).catch(e => { if (live) { setErr(why(e)); setData(d => d ?? { installed: [], available: [], marketplaces: [] }); } });
    return () => { live = false; };
  }, [api, cwd, reload]);

  const installedIds = useMemo(() => new Set(data?.installed.map(p => p.id)), [data]);
  const found = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.available ?? []).filter(p => !installedIds.has(p.id) && (!market || p.marketplace === market) && (!t || p.name.toLowerCase().includes(t) || p.description.toLowerCase().includes(t)))
      .sort((a, b) => (b.installs ?? 0) - (a.installs ?? 0));
  }, [data, q, market, installedIds]);

  const act = async (action: 'install' | 'uninstall' | 'enable' | 'disable' | 'update', p: { id: string; scope: PluginScope }, acceptCommand?: string) => {
    const key = `${action}:${p.id}`;
    setBusy(key); setErr(''); setNote('');
    try {
      const r = await api.pluginAction({ action, id: p.id, scope: p.scope, ...(p.scope !== 'user' && cwd ? { cwd } : {}), ...(acceptCommand ? { acceptCommand } : {}) });
      if ('needsAccept' in r) { if (action === 'install' || action === 'update') setAccept({ id: p.id, scope: p.scope, action, ...r.needsAccept }); return; }
      setAccept(null); setConfirm('');
      setNote(`${p.id.split('@')[0]}: ${{ install: 'installed', uninstall: 'uninstalled', enable: 'turned on', disable: 'turned off', update: 'updated' }[action]} — Claude Code loads plugins when a session starts.`);
      setReload(n => n + 1);
    } catch (e) { setErr(why(e)); } finally { setBusy(''); }
  };
  const mk = async (action: 'add' | 'update' | 'remove', o: { source?: string; name?: string }) => {
    setBusy(`m:${action}:${o.name ?? o.source}`); setErr(''); setNote('');
    try { await api.marketplaceAction({ action, ...o }); setNote(`Marketplace ${o.name ?? o.source}: ${action === 'add' ? 'added' : action === 'update' ? 'updated' : 'removed'}.`); setSource(''); setConfirm(''); setReload(n => n + 1); }
    catch (e) { setErr(why(e)); } finally { setBusy(''); }
  };
  const srcOk = /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/.test(source.trim()) || /^https:\/\/\S+$/.test(source.trim());

  return (
    <div className="cplug">
      {err && <div className="ccfg-err" role="alert">{err}</div>}
      {note && <div className="ccfg-ok" role="status">✓ {note}</div>}
      {accept && <div className="card cplug-accept" role="alertdialog" aria-label="Read the install command">
        <b>{accept.id} installs by running this command on your computer</b>
        <pre className="mono">{accept.command}</pre>
        <small className="sub">It comes from the plugin’s marketplace. Run it only if you trust that marketplace — it runs as you.</small>
        <div className="cplug-acts"><button type="button" className="btn" onClick={() => setAccept(null)}>Cancel</button>
          <button type="button" className="btn danger" disabled={!!busy} onClick={() => void act(accept.action, accept, accept.sha256)}>{busy ? 'Running…' : 'Run it and install'}</button></div>
      </div>}
      {!data && <div className="card skel" style={{ height: 200 }} />}
      {data && <>
        <section className="card" aria-label="Installed plugins"><h4>Installed <small>{data.installed.filter(p => p.enabled).length} on · {data.installed.length} installed</small></h4>
          {!data.installed.length ? <div className="sub">No plugins yet — pick one below.</div> : <ul className="cplug-list">{data.installed.map(p => {
            const [name, mkt] = p.id.split('@');
            return <li key={`${p.scope}:${p.id}`} className={p.enabled ? '' : 'off'}>
              <label className="cplug-sw" title={p.enabled ? 'Turn it off (it stays installed)' : 'Turn it on'}><input type="checkbox" checked={p.enabled} disabled={!!busy} aria-label={`${name} on`} onChange={() => void act(p.enabled ? 'disable' : 'enable', p)} /></label>
              <div className="cplug-main"><b>{name}</b> <span className="sub">@{mkt}</span> <span className="cmcp-t">{SCOPE_NAME[p.scope] ?? p.scope}</span>{p.version && <span className="mono sub cplug-v">{p.version.slice(0, 12)}</span>}
                {p.mcpServers.length > 0 && <div className="cmcp-keys">{p.mcpServers.map(s => <span key={s} className="chip" title="An MCP server this plugin brings">{s}</span>)}</div>}</div>
              <button type="button" className="btn tiny" disabled={!!busy} onClick={() => void act('update', p)}>{busy === `update:${p.id}` ? 'Updating…' : 'Update'}</button>
              {confirm === `u:${p.id}` ? <span className="cmcp-conf">Uninstall? <button type="button" className="btn danger tiny" disabled={!!busy} onClick={() => void act('uninstall', p)}>{busy === `uninstall:${p.id}` ? 'Removing…' : 'Uninstall'}</button><button type="button" className="btn tiny" onClick={() => setConfirm('')}>Keep</button></span>
                : <button type="button" className="btn tiny" aria-label={`Uninstall ${name}`} onClick={() => setConfirm(`u:${p.id}`)}>Uninstall</button>}
            </li>;
          })}</ul>}
        </section>
        <section className="card" aria-label="Find plugins"><h4>Find plugins <small>{data.available.length} in your marketplaces</small></h4>
          <div className="cplug-find">
            <input type="search" aria-label="Search plugins" placeholder="Search by name or what it does" value={q} onChange={e => { setQ(e.target.value); setMore(PAGE); }} />
            <select aria-label="Marketplace" value={market} onChange={e => { setMarket(e.target.value); setMore(PAGE); }}><option value="">All marketplaces</option>{data.marketplaces.map(m => <option key={m.name} value={m.name}>{m.name}</option>)}</select>
            <label className="ccfg-folder">Install for <select aria-label="Install for" value={scopeFor} onChange={e => setScopeFor(e.target.value as PluginScope)}><option value="user">You · every project</option><option value="project" disabled={!cwd}>This project · shared</option><option value="local" disabled={!cwd}>This project · only you</option></select></label>
          </div>
          {!found.length ? <div className="sub">{q ? 'Nothing matches.' : 'Nothing more to install.'}</div> : <ul className="cplug-list">{found.slice(0, more).map(p => <li key={p.id}>
            <div className="cplug-main"><b>{p.name}</b> <span className="sub">@{p.marketplace}</span>{p.installs !== undefined && <span className="sub cplug-v">{p.installs.toLocaleString('en-US')} installs</span>}<div className="sub cplug-desc">{p.description}</div></div>
            <button type="button" className="btn tiny" disabled={!!busy} aria-label={`Install ${p.name}`} onClick={() => void act('install', { id: p.id, scope: scopeFor })}>{busy === `install:${p.id}` ? 'Installing…' : 'Install'}</button>
          </li>)}</ul>}
          {found.length > more && <button type="button" className="linkbtn" onClick={() => setMore(n => n + PAGE)}>Show more ({found.length - more})</button>}
        </section>
        <section className="card" aria-label="Marketplaces"><h4>Marketplaces <small>where plugins come from</small></h4>
          <ul className="cplug-list">{data.marketplaces.map(m => <li key={m.name}><div className="cplug-main"><b>{m.name}</b> <span className="mono sub">{m.source}</span></div>
            <button type="button" className="btn tiny" disabled={!!busy} onClick={() => void mk('update', { name: m.name })}>Update</button>
            {confirm === `m:${m.name}` ? <span className="cmcp-conf">Remove? <button type="button" className="btn danger tiny" disabled={!!busy} onClick={() => void mk('remove', { name: m.name })}>Remove</button><button type="button" className="btn tiny" onClick={() => setConfirm('')}>Keep</button></span>
              : <button type="button" className="btn tiny" aria-label={`Remove marketplace ${m.name}`} onClick={() => setConfirm(`m:${m.name}`)}>Remove</button>}</li>)}</ul>
          <form className="cplug-find" onSubmit={e => { e.preventDefault(); if (srcOk) void mk('add', { source: source.trim() }); }}>
            <input aria-label="New marketplace" placeholder="owner/repo or https://…/marketplace.json" value={source} onChange={e => setSource(e.target.value)} spellCheck={false} />
            <button type="submit" className="btn tiny" disabled={!srcOk || !!busy}>Add marketplace</button></form>
        </section>
      </>}
    </div>
  );
}
