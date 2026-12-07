const MASK = '[REDACTED]';

/** "gke_acme-prod_me-west1_acme-prod-cluster": lowercase words (with short numbers) joined by - or _ — a name, not a secret */
function readableName(m: string): boolean {
  const segs = m.split(/[-_]/);
  return segs.length >= 3 && segs.every(x => /^[a-z]{2,}\d{0,3}$|^\d{1,4}$|^[a-z]\d{0,3}$/.test(x));
}

// Order matters: specific token shapes first, then key=value forms, then generic long secrets.
const RULES: [RegExp, string | ((...m: string[]) => string)][] = [
  // a private key pasted whole (a heredoc, a JSON string with \n): the block goes, the command around it stays
  [/-----BEGIN ([A-Z0-9 ]*)PRIVATE KEY( BLOCK)?-----[\s\S]*?(?:-----END \1PRIVATE KEY\2-----|$)/g, MASK],
  // a JWT (three base64url parts)
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, MASK],
  // --password VALUE (space-separated)
  [/((?:^|\s)--(?:password|passwd|token|api-key|secret|account-key|client-secret|sas-token|access-key|secret-key)\s+)(?!-)(\"[^\"]*\"|'[^']*'|\S+)/g, `$1${MASK}`],
  // openssl -passin / -passout pass:VALUE
  [/((?:^|\s)-pass(?:in|out)\s+pass:)\S+/g, `$1${MASK}`],
  // -p VALUE (a space) only after tools that take a password that way
  [/(\b(?:sshpass|docker login|podman login|helm registry login)\b[^|;&\n]*?\s-p\s+)(?!-)(\"[^\"]*\"|'[^']*'|\S+)/g, `$1${MASK}`],
  // private_key / private_key_id in JSON or key=value
  [/((?:^|[^\w])"?[a-z0-9_]*private[_-]?key[a-z0-9_]*"?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,}]+)/gi, `$1${MASK}`],
  [/(Authorization\s*:\s*)[^"'\n]+/gi, `$1${MASK}`],
  [/((?:Cookie|Set-Cookie|X-Api-Key|Api-Key|Proxy-Authorization)\s*:\s*)[^"'\n]+/gi, `$1${MASK}`],
  // credentials embedded in any URL: scheme://user:pass@host
  [/([a-z][a-z0-9+.-]*:\/\/[^\s:/@"']+):[^\s@"'/]+@/gi, `$1:${MASK}@`],
  // curl -u / --user user:pass (keeps the user name, masks the password)
  [/((?:^|\s)(?:-u|--user)\s+["']?[^\s:"']*:)[^\s"']+/g, `$1${MASK}`],
  // mysql-style -pPASSWORD (attached value); a closing quote, backtick or bracket after a bare -p is prose, not a password
  [/((?:^|\s)-p)(?=[^\s\-`'"),.;:\]}])(?!(?:ath|rune|rint0?|rintf|erm|thread|edantic|ipe|arents|ass(?:in|out)|ort|rofile|roject|latform|ackage|olicy|retty|review|ython|ush|ull|wd|id|rocess|ty)(?=[\s=]|$))\S+/g, `$1${MASK}`],
  // … and a quoted one: -p'S3cret!' / -p"hunter2" (the quotes close right after the value: "claude -p", stays prose)
  [/((?:^|\s)-p)(['"])[^'"\s]+\2/g, `$1${MASK}`],
  [/\b(?:sk-ant-|sk-)[A-Za-z0-9_-]{8,}/g, MASK],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, MASK],
  [/\bxox[abepr]-[A-Za-z0-9-]+/g, MASK],
  [/\bxapp-[A-Za-z0-9-]+/g, MASK],
  [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{8,}/g, MASK],
  [/\bhf_[A-Za-z0-9]{30,}/g, MASK],
  [/\bglpat-[A-Za-z0-9_-]{20,}/g, MASK],
  [/(hooks\.slack\.com\/(?:services|workflows|triggers)\/)[A-Za-z0-9/_-]+/g, `$1${MASK}`],
  [/\bAKIA[0-9A-Z]{16}\b/g, MASK],
  // a Google API key
  [/\bAIza[0-9A-Za-z_-]{35}(?![\w-])/g, MASK],
  // secrets carried in a URL query: signatures (Azure SAS, S3 / GCS signed URLs), OAuth codes and tokens, API keys
  [/([?&](?:sig|signature|x-amz-signature|x-goog-signature|key|code|access_token|id_token|refresh_token|client_secret)=)[^&\s"'#<>)]+/gi, `$1${MASK}`],
  [/\b([A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|(?<![A-Z])PAT(?![A-Z]))[A-Z0-9_]*)=("[^"]*"|'[^']*'|\S+)/g, `$1=${MASK}`],
  [/\b([a-z0-9_-]*(?:password|passwd|pwd|token|secret|api[_-]?key|access[_-]?key|auth))(["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s&"']+)/gi, `$1$2${MASK}`],
  // long opaque tokens: no '/', must mix letters and digits (so paths and kebab-case names survive)
  [/(?<![\w/.-])[A-Za-z0-9+_-]{40,}={0,2}(?![\w/.-])/g, (m: string) => (/[0-9]/.test(m) && /[A-Za-z]/.test(m) && !readableName(m) ? MASK : m)],
];

export function redact(s: string): string {
  let out = s;
  for (const [re, rep] of RULES) out = out.replace(re, rep as string);
  // collapse a mask swallowed by another mask (e.g. "NAME=[REDACTED]" re-matched)
  return out.replace(/\[REDACTED\](?:\[REDACTED\])+/g, MASK);
}

export function redactUrl(u: string): string {
  try {
    const url = new URL(u);
    url.username = '';
    url.password = '';
    return redact(`${url.origin}${url.pathname}`);
  } catch {
    return redact(u);
  }
}

export function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max) + '…' : s;
}
