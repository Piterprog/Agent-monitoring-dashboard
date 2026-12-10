import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { Settings } from './Settings';
import { HttpError } from '../api';
vi.mock('../hostProbe', () => ({ probeName: vi.fn(async (h: string, p: string) => ({ state: 'ok', url: `http://${h}:${p}` })) }));

const base = { retentionDays: 30, theme: 'light', apiKeyMode: false, sessionFilter: 'work', view: 'graph', logOpen: false, logHeight: 240, notifyApproval: true, notifyTurn: true, notifySound: false, remindMin: 5, dailyBudgetUsd: null, customHost: null, plan: null, planPriceUsd: null, planConfirmed: false, notifyLimits: true } as never;
const api = { get: vi.fn().mockResolvedValue({}), storage: vi.fn().mockResolvedValue(null) } as never;

describe('Settings', () => {
  it('has no API-key switch: whether $ is real spend comes from the account itself', () => {
    render(<Settings api={api} profile={{ name: 'P', createdAt: 0 }} settings={base} onChange={() => {}} onClose={() => {}} />);
    expect(screen.queryByText(/I use an API key/)).toBeNull();
  });
  it('the theme switch lives in the top bar, not here', () => {
    render(<Settings api={api} profile={{ name: 'P', createdAt: 0 }} settings={base} onChange={() => {}} onClose={() => {}} />);
    expect(screen.queryByLabelText('Dim theme')).toBeNull();
  });
  it('Plan & limits: the plan picker, and the helper command with a Copy button when limits are off', () => {
    const save = vi.fn().mockResolvedValue(base);
    render(<Settings api={{ ...(api as object), updateSettings: save } as never} profile={{ name: 'P', createdAt: 0 }} settings={base} detected="team" onChange={() => {}} onClose={() => {}} />);
    expect(screen.getByRole('radio', { name: /Team/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('sh helper/install.sh')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copy install command/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /Ultra/ }));
    expect(save).toHaveBeenCalledWith({ plan: 'ultra', planPriceUsd: null, planConfirmed: true });
  });
  it('opened from "Enable limits": the Plan & limits section is brought into view and marked', () => {
    const { container } = render(<Settings api={api} profile={{ name: 'P', createdAt: 0 }} settings={base} detected="team" focus="limits" onChange={() => {}} onClose={() => {}} />);
    expect(container.querySelector('#plan-limits')!.className).toContain('spot'); // not .focus — that class is the full-screen focus overlay
    expect(document.documentElement.scrollTop).toBe(0); // only the dialog scrolls
  });
  it('a toggle for limit warnings', () => {
    render(<Settings api={api} profile={{ name: 'P', createdAt: 0 }} settings={base} detected="team" onChange={() => {}} onClose={() => {}} />);
    expect(screen.getByLabelText(/before Current session or Current week runs out/)).toBeInTheDocument();
  });
});

describe('Settings: desktop notifications permission', () => {
  it('not allowed yet: the Allow button comes first, above the switches it makes work', () => {
    const N = { permission: 'default', requestPermission: vi.fn().mockResolvedValue('granted') };
    vi.stubGlobal('Notification', N);
    try {
      render(<Settings api={api} profile={{ name: 'P', createdAt: 0 }} settings={base} onChange={() => {}} onClose={() => {}} />);
      const allow = screen.getByRole('button', { name: 'Allow desktop notifications' });
      const first = screen.getByText('Needs input');
      expect(allow.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    } finally { vi.unstubAllGlobals(); }
  });
});

describe('Settings: saving', () => {
  const profile = { name: 'P', createdAt: 0 };
  const team = { ...(base as object), retentionDays: 30, plan: 'team', planPriceUsd: 200, planConfirmed: true } as never;
  it('lowering the history kept asks first — it deletes older history now', async () => {
    const save = vi.fn().mockResolvedValue(team);
    render(<Settings api={{ ...(api as object), updateSettings: save } as never} profile={profile} settings={team} onChange={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('radio', { name: '7d' }));
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog').textContent).toMatch(/older than 7 days/);
    fireEvent.click(screen.getByRole('button', { name: /Delete older history/ }));
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith({ retentionDays: 7 }));
  });
  it('keeping history longer needs no question; Cancel keeps it as it was', async () => {
    const save = vi.fn().mockResolvedValue(team);
    render(<Settings api={{ ...(api as object), updateSettings: save } as never} profile={profile} settings={{ ...(team as object), retentionDays: 7 } as never} onChange={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('radio', { name: '1d' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: '30d' }));
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith({ retentionDays: 30 }));
    expect(save).toHaveBeenCalledTimes(1);
  });
  it('a failed save says so instead of failing silently', async () => {
    const save = vi.fn().mockRejectedValue(new Error('500 boom'));
    render(<Settings api={{ ...(api as object), updateSettings: save } as never} profile={profile} settings={team} onChange={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByLabelText(/^Needs input: when a session needs my approval/));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't save/);
  });
  it('the seat price is saved once you stop typing, not on every keystroke', async () => {
    vi.useFakeTimers();
    try {
      const save = vi.fn().mockResolvedValue(team);
      render(<Settings api={{ ...(api as object), updateSettings: save } as never} profile={profile} settings={{ ...(team as object), planPriceUsd: null } as never} onChange={() => {}} onClose={() => {}} />);
      const price = screen.getByLabelText('Seat price per month (USD)');
      for (const v of ['2', '20', '200']) fireEvent.change(price, { target: { value: v } });
      expect(price).toHaveValue(200);
      expect(save).not.toHaveBeenCalled();
      await act(async () => { vi.advanceTimersByTime(800); });
      expect(save).toHaveBeenCalledTimes(1);
      expect(save).toHaveBeenCalledWith({ plan: 'team', planPriceUsd: 200, planConfirmed: true });
    } finally { vi.useRealTimers(); }
  });
  it('a seat price typed just before closing is still saved', () => {
    const save = vi.fn().mockResolvedValue(team);
    const { unmount } = render(<Settings api={{ ...(api as object), updateSettings: save } as never} profile={profile} settings={{ ...(team as object), planPriceUsd: null } as never} onChange={() => {}} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Seat price per month (USD)'), { target: { value: '150' } });
    unmount();
    expect(save).toHaveBeenCalledWith({ plan: 'team', planPriceUsd: 150, planConfirmed: true });
  });
  it('opened at Plan & limits: later changes do not scroll the dialog back there', () => {
    const { container, rerender } = render(<Settings api={api} profile={profile} settings={team} focus="limits" onChange={() => {}} onClose={() => {}} />);
    const modal = container.querySelector<HTMLElement>('.modal')!;
    modal.scrollTop = 500;
    rerender(<Settings api={api} profile={profile} settings={{ ...(team as object), notifySound: true } as never} focus="limits" onChange={() => {}} onClose={() => {}} />);
    expect(modal.scrollTop).toBe(500);
  });
});

describe('Settings: Open it by name', () => {
  it('a public name refused by the server is explained under the field', async () => {
    const save = vi.fn().mockRejectedValue(new HttpError('not local', 400));
    render(<Settings api={{ ...(api as object), updateSettings: save } as never} profile={{ name: 'P', createdAt: 0 }} settings={base} onChange={() => {}} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Local name'), { target: { value: 'evil.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save & check' }));
    expect(await screen.findByText(/Not allowed — use a local-only name/)).toBeInTheDocument();
  });
});

describe('Settings follows the plan', () => {
  it.each(['free', 'pro', 'proAnnual', 'max', 'ultra', 'team', 'enterprise'])('%s: offers limit warnings; seat price only for Team / Enterprise', plan => {
    render(<Settings api={api} profile={{ name: 'P', createdAt: 0 }} settings={{ ...(base as object), plan } as never} detected="max" onChange={() => {}} onClose={() => {}} />);
    expect(screen.getByText("Limit warnings")).toBeInTheDocument();
    // plain words, no mid-sentence Capitals that read like a typo
    expect(screen.getByText(/^Session or weekly limit at 80%, 95%, or on pace to run out before the reset$/)).toBeInTheDocument();
    const label = { free: 'Free', pro: 'Pro', proAnnual: 'Pro (annual)', max: 'Max', ultra: 'Ultra', team: 'Team', enterprise: 'Enterprise' }[plan];
    expect(screen.getAllByRole('radio').find(r => r.querySelector('b')?.textContent === label)).toHaveAttribute('aria-checked', 'true');
    expect(!!screen.queryByLabelText('Seat price per month (USD)')).toBe(plan === 'team' || plan === 'enterprise');
  });
  it('API key: no limit warnings to switch on (an API key has no plan limits)', () => {
    render(<Settings api={api} profile={{ name: 'P', createdAt: 0 }} settings={{ ...(base as object), plan: 'api' } as never} detected="team" onChange={() => {}} onClose={() => {}} />);
    expect(screen.queryByText("Limit warnings")).toBeNull();
    expect(screen.getByRole('radio', { name: /^API key/ })).toHaveAttribute('aria-checked', 'true');
  });
});

describe('Settings: deferred fixes', () => {
  const P = { name: 'P', createdAt: 0 };
  it('the reminder interval is a radio group with the chosen one checked', () => {
    render(<Settings api={api} profile={P} settings={{ ...(base as object), remindEveryMin: 5 } as never} onChange={() => {}} onClose={() => {}} />);
    const g = screen.getByRole('radiogroup', { name: /Repeat while still waiting/ });
    const radios = Array.from(g.querySelectorAll('[role="radio"]'));
    expect(radios.map(r => r.textContent)).toEqual(['off', '2 min', '5 min', '10 min', '15 min']);
    expect(radios.filter(r => r.getAttribute('aria-checked') === 'true').map(r => r.textContent)).toEqual(['5 min']);
  });
  it('Show API-equivalent cost: a switch on a plan (off by default) with a one-line explanation; it saves at once', async () => {
    const save = vi.fn().mockResolvedValue({ ...(base as object), plan: 'team', showCost: true });
    render(<Settings api={{ ...(api as object), updateSettings: save } as never} profile={P} settings={{ ...(base as object), plan: 'team', showCost: false } as never} onChange={() => {}} onClose={() => {}} />);
    const box = screen.getByRole('checkbox', { name: /Show API-equivalent cost/ });
    expect(box).not.toBeChecked();
    expect(screen.getByText(/not a bill/i)).toBeInTheDocument();
    await act(async () => { fireEvent.click(box); });
    expect(save).toHaveBeenCalledWith({ showCost: true });
  });
  it('Show background runs: a switch in History & storage (off by default) that says what they are; it saves at once', async () => {
    const save = vi.fn().mockResolvedValue({ ...(base as object), showBackground: true });
    render(<Settings api={{ ...(api as object), updateSettings: save } as never} profile={P} settings={{ ...(base as object), showBackground: false } as never} onChange={() => {}} onClose={() => {}} />);
    const box = screen.getByRole('checkbox', { name: /Show background runs/ });
    expect(box).not.toBeChecked();
    expect(screen.getByText(/temporary folder/i)).toBeInTheDocument();
    await act(async () => { fireEvent.click(box); });
    expect(save).toHaveBeenCalledWith({ showBackground: true });
  });
  it('API key: no cost switch ($ is real spend, always shown)', () => {
    render(<Settings api={api} profile={P} settings={{ ...(base as object), plan: 'api', showCost: false } as never} onChange={() => {}} onClose={() => {}} />);
    expect(screen.queryByRole('checkbox', { name: /Show API-equivalent cost/ })).toBeNull();
    expect(screen.getByPlaceholderText('none')).toBeInTheDocument(); // the daily budget stays
  });
  it('the daily budget ($) is hidden on a plan while costs are hidden, shown with the switch on', () => {
    const { unmount } = render(<Settings api={api} profile={P} settings={{ ...(base as object), plan: 'team', showCost: false } as never} onChange={() => {}} onClose={() => {}} />);
    expect(screen.queryByText(/My daily budget/)).toBeNull();
    unmount();
    render(<Settings api={api} profile={P} settings={{ ...(base as object), plan: 'team', showCost: true } as never} onChange={() => {}} onClose={() => {}} />);
    expect(screen.getByText(/My daily budget/)).toBeInTheDocument();
  });
  it('daily budget: a non-number is explained and not saved; a good value shows "Saved"', async () => {
    const save = vi.fn().mockResolvedValue(base);
    render(<Settings api={{ ...(api as object), updateSettings: save } as never} profile={P} settings={{ ...(base as object), plan: 'api' } as never} onChange={() => {}} onClose={() => {}} />);
    const input = screen.getByPlaceholderText('none');
    const btn = () => input.parentElement!.querySelector('button')!;
    fireEvent.change(input, { target: { value: 'abc' } });
    fireEvent.click(btn());
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByText(/Enter a number/)).toBeInTheDocument();
    fireEvent.change(input, { target: { value: '12.5' } });
    expect(screen.queryByText(/Enter a number/)).toBeNull();
    await act(async () => { fireEvent.click(btn()); });
    expect(save).toHaveBeenCalledWith({ dailyBudgetUsd: 12.5 });
    expect(screen.getByText('Saved')).toBeInTheDocument();
  });
  it('Open it by name: a failed Remove is shown', async () => {
    const save = vi.fn().mockRejectedValue(new Error('500'));
    render(<Settings api={{ ...(api as object), updateSettings: save } as never} profile={P} settings={{ ...(base as object), customHost: 'agents.localhost' } as never} onChange={() => {}} onClose={() => {}} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove' })); });
    expect(await screen.findByText(/Couldn't remove/)).toBeInTheDocument();
  });
  it('no plan chosen and the account unknown: no card is marked "detected"', () => {
    render(<Settings api={api} profile={P} settings={base} onChange={() => {}} onClose={() => {}} />);
    expect(screen.getAllByRole('radio').filter(r => r.textContent!.includes('detected'))).toHaveLength(0);
  });
  const withHealth = async (helpers: object) => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ json: async () => ({ helpers }) } as Response);
    render(<Settings api={api} profile={P} settings={base} onChange={() => {}} onClose={() => {}} />);
    await act(async () => {});
    f.mockRestore();
  };
  it('helpers: limits and permission modes each say when they last reported', async () => {
    await withHealth({ limits: Date.now() - 3 * 60_000, modes: null });
    expect(screen.getByText(/Limits · last report 3m ago/)).toBeInTheDocument();
    expect(screen.getByText(/Permission modes · nothing yet/)).toBeInTheDocument();
  });
  const withConn = async (chat: object, health: object = {}, host: object = { os: 'unknown', docker: 'unknown', from: 'guess' }) => {
    const f = vi.spyOn(globalThis, 'fetch').mockImplementation(async (u: RequestInfo | URL) => ({ ok: true, json: async () => (String(u).includes('/api/chat/status') ? chat : String(u).includes('/api/host') ? host : { helpers: {}, installCmd: 'sh /r/helper/install.sh', bridgeCmd: 'sh /r/helper/bridge.sh', ...health }) }) as Response);
    render(<Settings api={api} profile={P} settings={base} focus="connections" onChange={() => {}} onClose={() => {}} />);
    await act(async () => {});
    return f;
  };
  it('Connections: the chat helper is running', async () => {
    const f = await withConn({ available: true });
    expect(screen.getByRole('heading', { name: 'Connections' })).toBeInTheDocument();
    expect(screen.getByText(/Chat helper · running/)).toBeInTheDocument();
    f.mockRestore();
  });
  it('Connections: answering terminal permission prompts here is a switch, OFF until you turn it on, saved through the chat helper', async () => {
    const f = await withConn({ available: true });
    const sw = screen.getByRole('checkbox', { name: /Answer terminal prompts and questions here/ });
    expect(sw).not.toBeChecked();
    expect(sw).toHaveAccessibleDescription(/one answer for that one prompt/);
    expect(sw).toHaveAccessibleDescription(/already open when you installed the helper keeps asking only in its terminal until you restart it/);
    await act(async () => { fireEvent.click(sw); });
    const call = f.mock.calls.find(c => String(c[0]).includes('/api/chat/approvals'));
    expect(call && JSON.parse(String((call[1] as RequestInit).body))).toEqual({ on: true });
    expect(sw).toBeChecked();
    f.mockRestore();
  });
  it('Connections: the switch shows on only when the helper says so', async () => {
    const f = await withConn({ available: true, approvals: true });
    expect(screen.getByRole('checkbox', { name: /Answer terminal prompts and questions here/ })).toBeChecked();
    f.mockRestore();
  });
  it('Connections: a chat helper from an older version cannot do it — no switch, a restart note', async () => {
    const f = await withConn({ available: true, outdated: true });
    expect(screen.queryByRole('checkbox', { name: /Answer terminal prompts and questions here/ })).toBeNull();
    f.mockRestore();
  });
  it('Connections: a hook installed from an older version says to run the install command again', async () => {
    const f = await withConn({ available: true, approvals: true }, { helpers: { modes: Date.now(), limits: Date.now(), hookAnswers: false } });
    expect(screen.getAllByText(/installed hook is from an older version/).length).toBeGreaterThan(0);
    f.mockRestore();
  });
  it('Profile: the name field is named "Your name" only (the Save button is not part of its label)', async () => {
    const f = await withConn({ available: true });
    expect(screen.getByRole('textbox', { name: 'Your name' })).toBeInTheDocument();
    f.mockRestore();
  });
  it('Connections: the chat helper is not running — the full start command, the stop command and the restart-after-reboot note', async () => {
    const f = await withConn({ available: false, reason: 'not-running' });
    expect(screen.getByText(/Chat helper · not running/)).toBeInTheDocument();
    expect(screen.getAllByText('sh /r/helper/bridge.sh').length).toBeGreaterThan(0);
    expect(screen.getByText(/sh \/r\/helper\/bridge\.sh stop/)).toBeInTheDocument();
    expect(screen.getByText(/after a restart of the computer/i)).toBeInTheDocument();
    f.mockRestore();
  });
  it('Connections, Linux: the helper does not answer (ufw drops Docker → host) — the exact rule for this machine', async () => {
    const rule = 'sudo ufw allow from 172.18.0.0/16 to 172.17.0.1 port 7421 proto tcp';
    const f = await withConn({ available: false, reason: 'no-answer' }, {}, { os: 'linux', docker: 'native', from: 'helper', firewall: 'ufw', firewallCmd: rule, bridgeAddr: '172.17.0.1' });
    expect(screen.getByText(/Chat helper · no answer/)).toBeInTheDocument();
    expect(screen.getAllByText(rule).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/ufw is on/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/172\.17\.0\.1/).length).toBeGreaterThan(0); // where it listens
    f.mockRestore();
  });
  it('Connections, macOS: no answer → restart the helper; no Linux firewall talk at all', async () => {
    const f = await withConn({ available: false, reason: 'no-answer' }, {}, { os: 'mac', docker: 'desktop', from: 'helper', bridgeAddr: '127.0.0.1' });
    expect(screen.getByText(/Chat helper · no answer/)).toBeInTheDocument();
    expect(screen.queryByText(/ufw|firewall|Linux/i)).toBeNull();
    expect(screen.getAllByText('sh /r/helper/bridge.sh').length).toBeGreaterThan(0);
    f.mockRestore();
  });
  it('Connections: a chat helper from an older version asks for a restart', async () => {
    const f = await withConn({ available: true, outdated: true });
    expect(screen.getByText(/started from an older version/)).toBeInTheDocument();
    f.mockRestore();
  });
  it('helpers: "Stopped reporting" (amber) when the last report is older than 30 min', async () => {
    await withHealth({ limits: Date.now() - 45 * 60_000, modes: Date.now() - 40 * 60_000 });
    const el = screen.getByText(/Stopped reporting/);
    expect(el.className).toContain('warnc');
    expect(el.textContent).toContain('40m ago');
  });
});

describe('Settings: QA round 4', () => {
  const profile = { name: 'P', createdAt: 0 };
  it('your name: Enter saves it, and a failed save is shown', async () => {
    const setProfile = vi.fn().mockRejectedValueOnce(new Error('500 boom')).mockResolvedValue({ name: 'Ann', createdAt: 0 });
    const onChange = vi.fn();
    render(<Settings api={{ ...(api as object), setProfile } as never} profile={profile} settings={base} onChange={onChange} onClose={() => {}} />);
    const box = screen.getByDisplayValue('P');
    fireEvent.change(box, { target: { value: ' Ann ' } });
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
    expect(setProfile).toHaveBeenCalledWith('Ann');
    expect(await screen.findByText(/Couldn't save — 500 boom/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save name' })); });
    expect(onChange).toHaveBeenLastCalledWith(base, { name: 'Ann', createdAt: 0 });
  });
  it('Open it by name: a dashboard that does not answer is not called "Not allowed"', async () => {
    const save = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    render(<Settings api={{ ...(api as object), updateSettings: save } as never} profile={profile} settings={base} onChange={() => {}} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Local name'), { target: { value: 'agents.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save & check' }));
    expect(await screen.findByText(/Couldn't save the name — Failed to fetch/)).toBeInTheDocument();
    expect(screen.queryByText(/Not allowed/)).toBeNull();
  });
});

describe('Settings: stuck / waiting alerts', () => {
  const P = { name: 'P', createdAt: 0 };
  const withAlerts = (stuck: number, wait: number) => ({ ...(base as object), alertStuckMin: stuck, alertWaitMin: wait }) as never;
  it('a switch per kind with its minutes; off = 0, on again = the default', async () => {
    const save = vi.fn().mockResolvedValue(base);
    const { rerender } = render(<Settings api={{ ...(api as object), updateSettings: save } as never} profile={P} settings={withAlerts(10, 5)} onChange={() => {}} onClose={() => {}} />);
    const stuck = screen.getByRole('checkbox', { name: /seems stuck/ });
    const wait = screen.getByRole('checkbox', { name: /waited for me too long/ });
    expect(stuck).toBeChecked(); expect(wait).toBeChecked();
    expect(screen.getByRole('spinbutton', { name: /Stuck after, minutes/ })).toHaveValue(10);
    expect(screen.getByRole('spinbutton', { name: /Waiting too long after, minutes/ })).toHaveValue(5);
    await act(async () => { fireEvent.click(stuck); });
    expect(save).toHaveBeenLastCalledWith({ alertStuckMin: 0 });
    rerender(<Settings api={{ ...(api as object), updateSettings: save } as never} profile={P} settings={withAlerts(0, 5)} onChange={() => {}} onClose={() => {}} />);
    expect(screen.queryByRole('spinbutton', { name: /Stuck after/ })).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: /seems stuck/ })); });
    expect(save).toHaveBeenLastCalledWith({ alertStuckMin: 10 });
  });
  it('minutes save on Enter / leaving the field; a refused value is explained', async () => {
    const save = vi.fn().mockResolvedValueOnce(base).mockRejectedValueOnce(new Error('400 {"error":"alertWaitMin must be a whole number of minutes, 0 (off) to 240"}'));
    render(<Settings api={{ ...(api as object), updateSettings: save } as never} profile={P} settings={withAlerts(10, 5)} onChange={() => {}} onClose={() => {}} />);
    const box = screen.getByRole('spinbutton', { name: /Waiting too long after, minutes/ });
    fireEvent.change(box, { target: { value: '3' } });
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
    expect(save).toHaveBeenLastCalledWith({ alertWaitMin: 3 });
    fireEvent.change(box, { target: { value: '2.5' } });
    await act(async () => { fireEvent.blur(box); });
    expect(save).toHaveBeenLastCalledWith({ alertWaitMin: 2.5 });
    expect(await screen.findByText(/whole number of minutes, 1 to 240/)).toBeInTheDocument();
  });
  it('points to the host notifier for when no dashboard tab is open', () => {
    render(<Settings api={api} profile={P} settings={withAlerts(10, 5)} onChange={() => {}} onClose={() => {}} />);
    expect(screen.getByText(/^sh (\S+\/)?helper\/notify\.sh start$/)).toBeInTheDocument(); // the full path once /api/health said it
  });
});

describe('Settings: evening day summary', () => {
  const day = { ...(base as object), notifyDaySummary: false, daySummaryAt: '18:00' } as never;
  it('off by default; the switch and the time save at once', async () => {
    const save = vi.fn(async (p: object) => ({ ...(day as object), ...p }));
    render(<Settings api={{ ...(api as object), updateSettings: save } as never} profile={{ name: 'P', createdAt: 0 }} settings={day} onChange={() => {}} onClose={() => {}} />);
    const box = screen.getByRole('checkbox', { name: /Day summary at/ });
    expect(box).not.toBeChecked();
    const time = screen.getByLabelText('Day summary time') as HTMLInputElement;
    expect(time.value).toBe('18:00');
    await act(async () => { fireEvent.click(box); });
    expect(save).toHaveBeenCalledWith({ notifyDaySummary: true });
    await act(async () => { fireEvent.change(time, { target: { value: '17:30' } }); fireEvent.blur(time); });
    expect(save).toHaveBeenCalledWith({ daySummaryAt: '17:30' });
  });

  it('a refused time is explained', async () => {
    const save = vi.fn().mockRejectedValue(new Error('400 daySummaryAt must be a 24-hour time HH:MM'));
    render(<Settings api={{ ...(api as object), updateSettings: save } as never} profile={{ name: 'P', createdAt: 0 }} settings={day} onChange={() => {}} onClose={() => {}} />);
    const time = screen.getByLabelText('Day summary time');
    await act(async () => { fireEvent.change(time, { target: { value: '' } }); fireEvent.blur(time); });
    expect(screen.getByText(/Pick a time, e\.g\. 18:00/)).toBeInTheDocument();
  });
  const P = { name: 'P', createdAt: 0 };
  it('sections in order of use: Notifications, Plan, Connections, History & storage, Open it by name, Profile', () => {
    const { container } = render(<Settings api={api} profile={P} settings={base} detected="team" onChange={() => {}} onClose={() => {}} />);
    const heads = [...container.querySelectorAll('.modal > .fld > span:first-child, .modal > div > .fld > span:first-child, .sethead')].map(h => h.textContent);
    expect([...container.querySelectorAll('.sethead')].map(h => h.textContent)).toEqual(['Notifications', 'Tips', 'Plan', 'Connections', 'History & storage', 'Open it by name', 'Profile', 'Keyboard shortcuts', 'About']);
    void heads;
    expect(container.textContent).not.toMatch(/don't miss anything/);
    expect(screen.getByText(/Session or weekly limit at 80%/)).toBeInTheDocument();
  });
  it('focus moves into the dialog when it opens and back to where it was when it closes', () => {
    const gear = document.createElement('button'); document.body.appendChild(gear); gear.focus();
    const { unmount } = render(<Settings api={api} profile={P} settings={base} onChange={() => {}} onClose={() => {}} />);
    expect(document.activeElement!.closest('[role=dialog]')).not.toBeNull();
    unmount();
    expect(document.activeElement).toBe(gear);
    gear.remove();
  });
  it('the plan picks up the detected plan when the account answers after the dialog opened', () => {
    const { rerender, container } = render(<Settings api={api} profile={P} settings={{ ...(base as object), plan: null } as never} detected={null} onChange={() => {}} onClose={() => {}} />);
    rerender(<Settings api={api} profile={P} settings={{ ...(base as object), plan: null } as never} detected="team" onChange={() => {}} onClose={() => {}} />);
    expect(container.querySelector('#set-plan [aria-checked=true]')?.textContent ?? container.querySelector('.plan-card.on, .pc.on')?.textContent ?? '').toMatch(/Team/);
  });
  it('the day summary time cannot be edited while the summary is off', () => {
    render(<Settings api={api} profile={P} settings={{ ...(base as object), notifyDaySummary: false } as never} onChange={() => {}} onClose={() => {}} />);
    expect(screen.getByLabelText(/Day summary time/)).toBeDisabled();
  });
  it('a side list of sections that jumps to each one; switches instead of bare checkboxes; long technical text behind Details', () => {
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.id); } as never;
    const { container } = render(<Settings api={api} profile={P} settings={base} detected="team" onChange={() => {}} onClose={() => {}} />);
    const nav = container.querySelector('nav.setnav')!;
    expect([...nav.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Notifications', 'Tips', 'Plan', 'Connections', 'History & storage', 'Open it by name', 'Profile', 'Keyboard shortcuts', 'About']);
    // tabs: one section on screen at a time, the chosen one marked in the list
    const pane = (id: string) => container.querySelector(`#${id}`)!.closest('.setpane')!;
    expect(pane('set-notify').classList.contains('on')).toBe(true);
    fireEvent.click(within(nav as HTMLElement).getByText('Plan'));
    expect(pane('set-plan').classList.contains('on')).toBe(true);
    expect(pane('set-notify').classList.contains('on')).toBe(false);
    expect(within(nav as HTMLElement).getByText('Plan').getAttribute('aria-current')).toBe('page');
    void scrolled;
    expect(container.querySelectorAll('.setcard').length).toBe(9);
    expect(container.querySelector('.setcard input[type=checkbox].switch')).not.toBeNull();
    expect([...container.querySelectorAll('details.setmore > summary')].length).toBeGreaterThanOrEqual(2);
  });
});

describe('Settings: keyboard shortcuts', () => {
  it('has a "Keyboard shortcuts" tab listing the keys (moved here from the header ? button)', () => {
    render(<Settings api={api} profile={{ name: 'P', createdAt: 0 }} settings={base} onChange={() => {}} onClose={() => {}} />);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Settings sections' })).getByRole('button', { name: 'Keyboard shortcuts' }));
    const pane = document.querySelector('#set-keys')!;
    expect(pane.textContent).toContain('Command palette');
    expect([...pane.querySelectorAll('kbd')].map(k => k.textContent)).toContain('Ctrl K');
  });

});

describe('Settings → About', () => {
  const status = (over: Record<string, unknown> = {}) => ({ installed: '0.1.2', enabled: false, checkedAt: null, error: null, latest: null, available: false, command: 'git pull && sh start.sh', ...over });
  const open = (settings: Record<string, unknown>, upd: Record<string, unknown>, save = vi.fn().mockResolvedValue({}), checkNow = vi.fn().mockResolvedValue(undefined), openUpdate = vi.fn()) => {
    const { container } = render(<Settings api={{ ...(api as object), updateSettings: save } as never} profile={{ name: 'P', createdAt: 0 }} settings={settings as never} onChange={() => {}} onClose={() => {}} update={{ status: status(upd) as never, checkNow, open: openUpdate }} />);
    fireEvent.click(within(container.querySelector('nav.setnav') as HTMLElement).getByText('About'));
    return { save, checkNow, openUpdate };
  };
  it('shows the installed version and a link to the changelog', () => {
    open({ ...(base as object), checkUpdates: false }, {});
    expect(screen.getByText('Agent Monitor v0.1.2')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Changelog/ }).getAttribute('href')).toBe('https://github.com/Piterprog/Agent-monitoring-dashboard/blob/main/CHANGELOG.md');
  });
  it('the version check says what it fetches (Agent Monitor and Claude Code), and turns on and off with the switch', () => {
    const { save } = open({ ...(base as object), checkUpdates: false }, {});
    const sw = screen.getByRole('checkbox', { name: /Check for new versions/ });
    expect(sw).not.toBeChecked();
    expect(screen.getByText(/On by default/)).toBeInTheDocument();
    expect(screen.getByText(/api\.github\.com/)).toBeInTheDocument();
    expect(screen.getByText(/Claude Code's changelog/)).toBeInTheDocument();
    expect(screen.getByText(/every 6 hours/i)).toBeInTheDocument();
    expect(screen.getByText(/nothing about you or your sessions/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check now' })).toBeDisabled();
    fireEvent.click(sw);
    expect(save).toHaveBeenCalledWith({ checkUpdates: true });
  });
  it('with the check on: Check now, the last check time, or that it failed', () => {
    const { checkNow } = open({ ...(base as object), checkUpdates: true }, { enabled: true, checkedAt: Date.now() - 60_000 });
    expect(screen.getByText(/Last checked/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
    expect(checkNow).toHaveBeenCalled();
  });
  it('a failed check says so', () => {
    open({ ...(base as object), checkUpdates: true }, { enabled: true, checkedAt: Date.now(), error: 'GitHub answered 403' });
    expect(screen.getByText(/Last check failed/)).toBeInTheDocument();
  });
  it('a check that found nothing newer says you are up to date', () => {
    open({ ...(base as object), checkUpdates: true }, { enabled: true, checkedAt: Date.now() - 60_000, available: false, latest: { version: '0.1.2', notes: '', url: 'u', publishedAt: '' } });
    expect(screen.getByText(/You're on the latest version/)).toBeInTheDocument();
  });
  it('an available update is named, with its version', () => {
    open({ ...(base as object), checkUpdates: true }, { enabled: true, checkedAt: Date.now(), available: true, latest: { version: '0.2.0', notes: '', url: 'u', publishedAt: '' } });
    expect(screen.getByText(/v0\.2\.0 is available/)).toBeInTheDocument();
  });
  it('an available update has its own Update button here, which opens the update window', () => {
    const { openUpdate } = open({ ...(base as object), checkUpdates: true }, { enabled: true, checkedAt: Date.now(), available: true, latest: { version: '0.2.0', notes: '', url: 'u', publishedAt: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update to v0.2.0' }));
    expect(openUpdate).toHaveBeenCalled();
  });
});

describe('Settings → Tips', () => {
  it('on / no pop-ups / off, and muted kinds come back with Unmute', async () => {
    const updateSettings = vi.fn(async (p: object) => Object.assign({}, base, p));
    const tipsMuted = vi.fn().mockResolvedValue([{ rule: 'model-mix', title: 'Pick the model per task' }]);
    const tipMute = vi.fn().mockResolvedValue(undefined);
    render(<Settings api={{ ...(api as unknown as object), updateSettings, tipsMuted, tipMute } as never} profile={{ name: 'P', createdAt: 0 }} settings={Object.assign({}, base, { tips: 'on' }) as never} onChange={() => {}} onClose={() => {}} focus="set-tips" />);
    const group = screen.getByRole('radiogroup', { name: 'Smart tips' });
    fireEvent.click(within(group).getByRole('radio', { name: 'No pop-ups' }));
    expect(updateSettings).toHaveBeenCalledWith({ tips: 'quiet' });
    fireEvent.click(await screen.findByRole('button', { name: /Unmute Pick the model per task/ }));
    expect(tipMute).toHaveBeenCalledWith('model-mix', false);
  });
});
