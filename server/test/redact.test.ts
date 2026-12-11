import { describe, it, expect } from 'vitest';
import { redact, redactUrl, truncate } from '../src/ingest/redact.js';

describe('redact', () => {
  it('masks Authorization header values', () => {
    expect(redact('curl -H "Authorization: Bearer abc.def" x')).toBe('curl -H "Authorization: [REDACTED]" x');
  });
  it('masks env-style secret assignments, keeping the name', () => {
    expect(redact('export ANTHROPIC_API_KEY=sk-ant-api03-AAAA')).toBe('export ANTHROPIC_API_KEY=[REDACTED]');
  });
  it('masks GitHub tokens inside URLs', () => {
    expect(redact('git clone https://ghp_abcdefghijklmnopqrstuvwxyz0123456789@github.com/x')).not.toContain('ghp_');
  });
  it('masks --password=value', () => {
    expect(redact('--password=hunter2')).toBe('--password=[REDACTED]');
  });
  it('masks AWS access keys', () => {
    expect(redact('aws AKIAABCDEFGHIJKLMNOP')).toBe('aws [REDACTED]');
  });
  it('masks token= query values but keeps other params', () => {
    expect(redact('token=xyz&a=1')).toBe('token=[REDACTED]&a=1');
  });
  it('masks Slack tokens and bare sk- keys', () => {
    expect(redact('xoxb-123-456-abc')).toBe('[REDACTED]');
    expect(redact('key sk-proj-ABCDEFGH12345678')).toBe('key [REDACTED]');
  });
  it('masks long opaque secrets (40+ chars)', () => {
    expect(redact('x ' + 'a1B2'.repeat(12) + ' y')).toBe('x [REDACTED] y');
  });
  it('leaves normal commands untouched', () => {
    expect(redact('npm test -- watcher')).toBe('npm test -- watcher');
    expect(redact('git log --oneline -n 5 src/watcher/tail.ts')).toBe('git log --oneline -n 5 src/watcher/tail.ts');
  });
});

describe('redact — review findings', () => {
  const cases: [string, string][] = [
    ['curl "https://x/cb?access_token=abc123"', 'abc123'],
    ['curl "https://x/cb?client_secret=s3cr3t"', 's3cr3t'],
    ['curl https://user:hunter2@host/x', 'hunter2'],
    ['psql postgres://admin:s3cret@db/app', 's3cret'],
    ['curl -u admin:hunter2 https://x', 'hunter2'],
    ['curl --user admin:hunter2 https://x', 'hunter2'],
    ['curl -H "Cookie: session=abcdef123" x', 'abcdef123'],
    ['mysql -phunter2 -u root', 'hunter2'],
  ];
  for (const [input, secret] of cases) it(`masks ${secret} in: ${input}`, () => { expect(redact(input)).not.toContain(secret); });
  it('keeps the readable parts', () => {
    expect(redact('psql postgres://admin:s3cret@db/app')).toContain('db/app');
    expect(redact('mysql -phunter2 -u root')).toContain('-u root');
  });
  it('a quoted -p password is masked too (mysql -p\'S3cret!\' / -p"hunter2")', () => {
    expect(redact("mysql -u root -p'S3cret!' db")).toBe('mysql -u root -p[REDACTED] db');
    expect(redact('mysql -p"hunter2" -u root')).toBe('mysql -p[REDACTED] -u root');
  });
  it('a quoted `claude -p` is a flag, not a password (prose and markdown keep it)', () => {
    expect(redact('can `claude -p` switch it?')).toBe('can `claude -p` switch it?');
    expect(redact('run "claude -p", then (git -p)')).toBe('run "claude -p", then (git -p)');
  });
});

describe('redact keeps paths readable', () => {
  it('does not treat long file paths as secrets', () => {
    const cmd = 'cd ~/work/platform-ops/logging-view-system/backend/src && grep -rn foo';
    expect(redact(cmd)).toBe(cmd);
    expect(redact('/Users/alex/.claude/projects/-Users-alex-agents-view-system/abc.jsonl')).toBe('/Users/alex/.claude/projects/-Users-alex-agents-view-system/abc.jsonl');
  });
  it('still masks a long random token', () => {
    expect(redact('x ' + 'a1B2c3D4'.repeat(6) + ' y')).toBe('x [REDACTED] y');
  });
});

describe('redactUrl', () => {
  it('drops query and fragment', () => {
    expect(redactUrl('https://h.com/p/q?token=1#f')).toBe('https://h.com/p/q');
  });
  it('strips credentials from the URL', () => {
    expect(redactUrl('https://user:pass@h.com/a')).toBe('https://h.com/a');
  });
  it('falls back to redact for non-URLs', () => {
    expect(redactUrl('not a url token=abc')).toBe('not a url token=[REDACTED]');
  });
});

describe('truncate', () => {
  it('caps length with ellipsis', () => {
    expect(truncate('a'.repeat(600), 500)).toHaveLength(501);
    expect(truncate('short', 500)).toBe('short');
  });
  it('readable resource names made of words stay visible; random long tokens are still masked', () => {
    expect(redact('P=gke_acme-prod_us-east1_acme-prod-cluster; D=gke_acme-dev-01_us-east1_acme-dev-01-gke')).toBe('P=gke_acme-prod_us-east1_acme-prod-cluster; D=gke_acme-dev-01_us-east1_acme-dev-01-gke');
    expect(redact('projects/acme-prod/locations/us-east1/clusters/acme-prod-cluster-2026-v1')).toContain('acme-prod-cluster-2026-v1');
    expect(redact('token aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5bC7dE9')).toContain('[REDACTED]');
    expect(redact('x 4f9a1c0e8b7d6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d')).toContain('[REDACTED]');
    expect(redact('k=Zq8_vR2-xT6_mN4-pL9_wK3-yH7_bJ5-cF1_dG8_eA2')).toContain('[REDACTED]');
  });
});

describe('redact: key files pasted into a command (heredocs are kept whole now)', () => {
  it('a PEM private key block is masked whole, the command around it stays', () => {
    const cmd = "cat > key.pem <<'EOF'\n-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA1x/abc+def/ghi\nQ2xvdWQgaXMgbm90IGEgc2VjcmV0/xyz==\n-----END RSA PRIVATE KEY-----\nEOF\nchmod 600 key.pem";
    const r = redact(cmd);
    expect(r).not.toContain('MIIEowIBAAKCAQEA');
    expect(r).not.toContain('Q2xvdWQ');
    expect(r).toContain('cat > key.pem');
    expect(r).toContain('chmod 600 key.pem');
  });
  it('a service-account JSON: private_key and client_secret values are masked', () => {
    const r = redact('{"type":"service_account","private_key_id":"abc123def456","private_key":"-----BEGIN PRIVATE KEY-----\\nMIIEvQ/xyz\\n-----END PRIVATE KEY-----\\n","client_secret":"s3cr3t-value","client_email":"x"}');
    expect(r).not.toContain('MIIEvQ');
    expect(r).not.toContain('abc123def456');
    expect(r).not.toContain('s3cr3t-value');
    expect(r).toContain('"type":"service_account"');
  });
});

describe('redact: secrets the review found getting through', () => {
  it('a PGP private key block in a heredoc', () => {
    const r = redact("cat > key.asc <<'EOF'\n-----BEGIN PGP PRIVATE KEY BLOCK-----\nlQOYBGXabc/def+ghi\n=Ab1c\n-----END PGP PRIVATE KEY BLOCK-----\nEOF");
    expect(r).not.toContain('lQOYBGXabc');
    expect(r).toContain('cat > key.asc');
  });
  it('a JWT', () => {
    expect(redact('curl -H x: eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c')).not.toContain('eyJzdWIi');
  });
  it('--password VALUE and a *_PAT variable; PATH stays', () => {
    expect(redact('mysql -u root --password hunter2 db')).toBe('mysql -u root --password [REDACTED] db');
    expect(redact('export GITHUB_PAT=abc123def456')).toBe('export GITHUB_PAT=[REDACTED]');
    expect(redact('export PATH=/usr/bin:$PATH')).toBe('export PATH=/usr/bin:$PATH');
  });
});

describe('secrets in URL queries', () => {
  it('masks signatures, codes and keys passed in a query string, keeps the rest of the URL', () => {
    const sas = 'https://acct.blob.core.windows.net/c/f?sv=2022-11-02&se=2026-12-31&sig=Ab%2Bcd%3D12xy';
    expect(redact(sas)).toBe('https://acct.blob.core.windows.net/c/f?sv=2022-11-02&se=2026-12-31&sig=[REDACTED]');
    expect(redact('https://x.example/cb?code=4/0AbC12&state=xyz')).toBe('https://x.example/cb?code=[REDACTED]&state=xyz');
    const fakeKey = ['AIza', 'SyA1234567890abcdefghijklmnopqrstuv'].join(''); // a made-up key, split so secret scanners do not flag the test
    expect(redact(`https://maps.example/api?key=${fakeKey}&q=x`)).toBe('https://maps.example/api?key=[REDACTED]&q=x');
    expect(redact('https://s3.example/o?X-Amz-Signature=abcd1234&X-Amz-Date=1')).toBe('https://s3.example/o?X-Amz-Signature=[REDACTED]&X-Amz-Date=1');
    expect(redact('https://x.example/?access_token=abc&client_secret=def')).toBe('https://x.example/?access_token=[REDACTED]&client_secret=[REDACTED]');
  });
  it('a Google API key alone is masked', () => {
    expect(redact(`export MAPS=${['AIza', 'SyA1234567890abcdefghijklmnopqrstuv'].join('')}`)).toContain('[REDACTED]');
    expect(redact(`use ${['AIza', 'SyA1234567890abcdefghijklmnopqrstuv'].join('')} here`)).toBe('use [REDACTED] here');
  });
  it('plain query parameters stay readable', () => {
    expect(redact('http://localhost:18085/?tab=traces&project=demo')).toBe('http://localhost:18085/?tab=traces&project=demo');
  });
});

describe('redact — audit 2026-12-07', () => {
  it('single-dash long options that start with p stay as they are', () => {
    for (const c of ['find . -path ./node_modules -prune -o -name "*.ts" -print', 'gcc -pthread -pedantic main.c', 'mkdir -parents x', 'xargs -print0'])
      expect(redact(c)).toBe(c);
    expect(redact('mysql -uroot -pS3cretPass db')).toBe('mysql -uroot -p[REDACTED] db');
  });
  it('openssl pass:VALUE, sshpass / docker login -p VALUE, cloud key flags', () => {
    expect(redact('openssl rsa -passin pass:hunter2 -in k.pem')).toBe('openssl rsa -passin pass:[REDACTED] -in k.pem');
    expect(redact('sshpass -p hunter2 ssh host')).toBe('sshpass -p [REDACTED] ssh host');
    expect(redact('docker login -u me -p hunter2pass reg.io')).toBe('docker login -u me -p [REDACTED] reg.io');
    expect(redact('az storage blob list --account-key abcDEF123==')).toBe('az storage blob list --account-key [REDACTED]');
    expect(redact('x --client-secret s3cr3t')).toBe('x --client-secret [REDACTED]');
  });
  it('common token shapes', () => {
    for (const t of ['hf_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7', 'glpat-' + 'Ab3dEf6hIj9lMn2pQr5t', 'sk_live_' + '51HabcDEF123xyz', 'rk_test_' + 'abc123DEF456', 'xoxe.xoxp-1-' + 'abc123', 'xapp-1-' + 'A0B1C2D3'])
      expect(redact(`use ${t} now`), t).not.toContain(t);
    const hook = 'https://hooks.slack.com/services/T0ABCDEF1/B0ABCDEF2/' + 'abcdefghijklmnopqrstuvwx';
    expect(redact(`curl -X POST ${hook}`)).not.toContain('abcdefghijklmnopqrstuvwx');
  });
});
