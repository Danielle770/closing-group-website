'use strict';
/*
 * Community lockdown test. Starts the real API on a temporary database and attacks it three ways:
 *   A) a scraping script on the member area (no account),
 *   B) a member account hopping Kehillot (and reading other Kehillot),
 *   C) a registered personal agent digging through the whole site.
 * Plus: the public pages are searched for the secret group prices, and the join form for bot / takeover holes.
 * Run:  node server/test/security-test.js        (exit code 0 = PASS)
 */
const { spawn } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-sec-'));
const PORT = 3199, BASE = `http://127.0.0.1:${PORT}`;
const SECRET = { 'rishon-lezion': 2345678, raanana: 3456789 };   // fake "secret" group prices for the test
fs.writeFileSync(path.join(TMP, 'projects.json'), JSON.stringify({
  'rishon-lezion': { kehilla: 'rishon-lezion', name: 'Rishon LeZion', currency: 'ILS', group_price: SECRET['rishon-lezion'] },
  raanana: { kehilla: 'raanana', name: "Ra'anana", currency: 'ILS', group_price: SECRET.raanana },
}));
const BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
const results = []; let failed = 0;
function check(group, name, ok, detail) { results.push({ group, name, ok, detail }); if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  [${group}] ${name}${detail ? '  — ' + detail : ''}`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let out = '';
const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], {
  env: { ...process.env, PORT: String(PORT), DB_PATH: path.join(TMP, 'members.db'), PROJECTS_FILE: path.join(TMP, 'projects.json'),
    SITE_URL: BASE, SITE_DIR: ROOT, ADMIN_EMAIL: 'closinggroupisrael@gmail.com', ADMIN_PASSWORD: 'test-admin-pw', SESSION_SECRET: 'test-secret',
    RESEND_API_KEY: '', BREVO_API_KEY: '', SMTP_HOST: '', TWILIO_ACCOUNT_SID: '', ANTHROPIC_API_KEY: '' },
});
srv.stdout.on('data', (d) => { out += d; }); srv.stderr.on('data', (d) => { out += d; });
const mails = () => out.split('[mail disabled] ').slice(1).map((b) => { const m = /^to=(\S+) subject="([^"]*)"\n([\s\S]*?)(?=\n\n\n|$)/.exec(b); return m ? { to: m[1], subject: m[2], text: m[3] } : null; }).filter(Boolean);
const alerts = () => mails().filter((m) => m.subject.startsWith('SECURITY'));

// A tiny browser: keeps its cookie, its IP (X-Forwarded-For from nginx) and its user agent.
function client({ ip, ua = BROWSER, key } = {}) {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    async req(method, url, body) {
      const h = { 'user-agent': ua, 'x-forwarded-for': ip, 'content-type': 'application/json' };
      if (!ua) delete h['user-agent'];
      if (cookie) h.cookie = cookie;
      if (key) h.authorization = 'Bearer ' + key;
      const r = await fetch(BASE + url, { method, headers: h, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
      const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
      const c = sc.find((x) => x.startsWith('cg_sess=')); if (c) cookie = c.split(';')[0];
      let j = null; const t = await r.text(); try { j = JSON.parse(t); } catch { j = t; }
      return { status: r.status, j, headers: r.headers, setCookie: !!c };
    },
  };
}
async function join(c, email, area, extra = {}) {
  const ft = (await c.req('GET', '/api/form-token')).j.ft;
  await sleep(2700); // a person takes a few seconds to fill the form
  return c.req('POST', '/api/join', { email, area, whatsapp: '+1 212 555 0' + String(Math.floor(Math.random() * 900) + 100), full_name: extra.name || 'Test Member',
    first_name: (extra.name || 'Test Member').split(' ')[0], last_name: 'Member', consent_terms: true, ft, ...extra });
}
const hasSecret = (x) => { const s = JSON.stringify(x); return Object.values(SECRET).some((v) => s.includes(String(v))); };
const admin = (method, url, body) => fetch(BASE + url, { method, headers: { authorization: 'Basic ' + Buffer.from('admin:test-admin-pw').toString('base64'), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });

(async () => {
  for (let i = 0; i < 50 && !/Closing Group API on/.test(out); i++) await sleep(100);
  if (!/Closing Group API on/.test(out)) { console.log(out); throw new Error('server did not start'); }

  // ---------- 0) public pages: no group prices, no member data ----------
  const files = []; (function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (/^(\.git|node_modules|server)$/.test(f)) continue;
    if (fs.statSync(p).isDirectory()) walk(p); else if (/\.(html|js|json|txt|xml|css)$/.test(f)) files.push(p); } })(ROOT);
  const leaks = files.filter((f) => { const s = fs.readFileSync(f, 'utf8'); return Object.values(SECRET).some((v) => s.includes(String(v))) || /group price (is|of) ₪|prix de groupe est de ₪/i.test(s); });
  check('Public pages', `${files.length} public files (pages, scripts, sitemap, robots) contain no group price`, leaks.length === 0, leaks.map((f) => path.relative(ROOT, f)).join(', '));
  check('Public pages', 'members-only prices file is not in the public website code', !fs.existsSync(path.join(ROOT, 'server', 'projects.json')));
  const robots = fs.readFileSync(path.join(ROOT, 'robots.txt'), 'utf8');
  check('Public pages', 'robots.txt closes /api/ (member data) to every crawler', /User-agent: \*[\s\S]*Disallow: \/api\//.test(robots));

  // ---------- A) scraping script on the member area ----------
  const G = 'A · Scraper script';
  let r = await client({ ip: '203.0.113.10', ua: 'python-requests/2.32' }).req('GET', '/api/member/project/rishon-lezion');
  check(G, 'script client (python-requests) refused at the member area', r.status === 403 && !hasSecret(r.j), `HTTP ${r.status}`);
  r = await client({ ip: '203.0.113.10', ua: 'curl/8.7.1' }).req('GET', '/api/member/project/raanana');
  check(G, 'curl refused', r.status === 403 && !hasSecret(r.j), `HTTP ${r.status}`);
  r = await client({ ip: '203.0.113.10', ua: 'Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)' }).req('GET', '/api/member/project/raanana');
  check(G, 'AI crawler (GPTBot) refused', r.status === 403, `HTTP ${r.status}`);
  r = await client({ ip: '203.0.113.10', ua: '' }).req('GET', '/api/member/project/raanana');
  check(G, 'empty user agent refused', r.status === 403, `HTTP ${r.status}`);
  const spoof = client({ ip: '203.0.113.11' }); // script pretending to be Safari, no account
  let codes = [];
  for (let i = 0; i < 40; i++) { const x = await spoof.req('GET', `/api/member/project/${i % 2 ? 'raanana' : 'rishon-lezion'}`); codes.push(x.status); if (hasSecret(x.j)) codes.push('LEAK'); }
  check(G, 'browser-disguised script without login: 40 fast requests, zero data', !codes.includes('LEAK') && codes.every((c) => c === 401 || c === 429), `401 ×${codes.filter((c) => c === 401).length}, then 429 ×${codes.filter((c) => c === 429).length}`);
  r = await spoof.req('GET', '/api/member/projects');
  check(G, 'no bulk listing endpoint', r.status === 404 && !hasSecret(r.j), `/api/member/projects → HTTP ${r.status}`);
  r = await spoof.req('GET', '/api/member/me');
  check(G, 'every API answer says noindex', /noindex/.test(r.headers.get('x-robots-tag') || ''), r.headers.get('x-robots-tag'));
  r = await client({ ip: '203.0.113.12', ua: 'python-requests/2.32' }).req('POST', '/api/join', { email: 'bot1@example.com', area: 'raanana', whatsapp: '+12125550111', consent_terms: true });
  check(G, 'script sign-up refused', r.status === 400 && !r.setCookie, `HTTP ${r.status} "${r.j.error}"`);
  const fast = client({ ip: '203.0.113.12' });
  let ft = (await fast.req('GET', '/api/form-token')).j.ft;
  r = await fast.req('POST', '/api/join', { email: 'bot2@example.com', area: 'raanana', whatsapp: '+12125550112', consent_terms: true, ft });
  check(G, 'sign-up filled in instantly (bot speed) refused', r.status === 400 && !r.setCookie, `"${r.j.error}"`);
  r = await fast.req('POST', '/api/join', { email: 'bot3@example.com', area: 'raanana', whatsapp: '+12125550113', consent_terms: true });
  check(G, 'sign-up without the form token refused', r.status === 400 && !r.setCookie, `"${r.j.error}"`);
  const farm = client({ ip: '203.0.113.13' }); const farmRes = [];
  for (let i = 0; i < 4; i++) farmRes.push((await join(farm, `farm${i}@example.com`, 'raanana')).status);
  check(G, 'mass sign-up from one connection stopped at the 4th account (+ team alerted)', farmRes.slice(0, 3).every((s) => s === 200) && farmRes[3] === 400 && alerts().some((a) => /Mass sign-up/.test(a.subject)), farmRes.join(', '));

  // ---------- B) member account hopping Kehillot ----------
  const H = 'B · Member hopping';
  const dan = client({ ip: '198.51.100.20' });
  r = await client({ ip: '198.51.100.21' }).req('POST', '/api/join', { email: 'nowa@example.com', area: 'raanana', consent_terms: true, ft: 'x' });
  check(H, 'no WhatsApp number, no entry', r.status === 400 && /WhatsApp/.test(r.j.error), `"${r.j.error}"`);
  r = await join(dan, 'dan.hopper@example.com', 'rishon-lezion', { name: 'Dan Hopper' });
  check(H, 'joins Rishon LeZion Kehilla (step 1 of 2)', r.status === 200 && r.setCookie, `HTTP ${r.status}`);
  r = await dan.req('GET', '/api/member/project/rishon-lezion');
  check(H, 'sees his own Kehilla group price', r.status === 200 && r.j.project.group_price === SECRET['rishon-lezion'], `group_price ${r.j.project && r.j.project.group_price}`);
  r = await dan.req('GET', '/api/member/project/raanana');
  check(H, "cannot see another Kehilla's price (Ra'anana)", r.status === 403 && !hasSecret(r.j), `HTTP ${r.status} "${r.j.error}"`);
  const thief = client({ ip: '198.51.100.99' });
  r = await join(thief, 'dan.hopper@example.com', 'raanana');
  check(H, "someone typing Dan's email gets no access and moves nothing (sign-in link goes to Dan)", r.status === 200 && !r.setCookie && r.j.signin === 'email' && (await thief.req('GET', '/api/member/project/rishon-lezion')).status === 401, JSON.stringify(r.j));
  r = await dan.req('POST', '/api/member/kehilla', { kehilla: 'raanana' });
  check(H, "switches to Ra'anana by himself (step 2 of 2)", r.status === 200 && r.j.steps_left === 0, JSON.stringify(r.j));
  r = await dan.req('GET', '/api/member/project/rishon-lezion');
  check(H, 'after switching, the old Kehilla is closed to him', r.status === 403 && !hasSecret(r.j), `HTTP ${r.status}`);
  const before = alerts().length;
  r = await dan.req('POST', '/api/member/kehilla', { kehilla: 'netanya' });
  check(H, 'third Kehilla refused with "We would like to speak with you personally…"', r.status === 403 && r.j.talk_to_us && /speak with you personally/.test(r.j.message), r.j.message);
  await sleep(200);
  check(H, 'team alerted: "Kehilla limit reached"', alerts().slice(before).some((a) => /Kehilla limit reached: Dan Hopper/.test(a.subject)));
  r = await dan.req('POST', '/api/member/kehilla', { kehilla: 'hadera' });
  check(H, 'tries again: account stopped (repeated switching)', r.status === 423 && r.j.locked, `HTTP ${r.status}`);
  r = await dan.req('GET', '/api/member/project/raanana');
  check(H, 'stopped account sees nothing, even his own Kehilla', r.status === 423 && !hasSecret(r.j), `HTTP ${r.status}`);
  r = await dan.req('POST', '/api/member/callback', { whatsapp: '+1 212 555 0199', note: 'wants to compare cities' });
  check(H, 'he can still leave his number; team alerted', r.status === 200 && (await sleep(150), alerts().some((a) => /Call back: Dan Hopper/.test(a.subject))));
  r = await admin('POST', '/api/admin/member/unlock', { email: 'dan.hopper@example.com' });
  const after = await dan.req('GET', '/api/member/project/raanana');
  check(H, 'only the team reopens him; then his own Kehilla works again', r.status === 200 && after.status === 200, `unlock ${r.status}, then HTTP ${after.status}`);
  r = await dan.req('POST', '/api/member/kehilla', { kehilla: 'netanya' });
  check(H, 'still cannot move himself after reopening (only the team moves him)', r.status === 403 || r.status === 423, `HTTP ${r.status}`);
  r = await admin('POST', '/api/admin/member/move', { email: 'dan.hopper@example.com', kehilla: 'rishon-lezion' });
  const moved = await dan.req('GET', '/api/member/project/rishon-lezion');
  check(H, 'team moves him from our end', r.status === 200 && moved.status === 200, `move ${r.status}, Rishon now HTTP ${moved.status}`);

  const quick = client({ ip: '198.51.100.30' });
  await join(quick, 'quick.reader@example.com', 'raanana', { name: 'Quick Reader' });
  let qs = []; for (let i = 0; i < 25; i++) qs.push((await quick.req('GET', '/api/member/project/raanana')).status);
  check(H, 'fast sequential page loads (25 in seconds) stop the account', qs.includes(423), `stopped at load #${qs.indexOf(423) + 1}`);

  // ---------- C) personal agent digging through the whole site ----------
  const A = 'C · Personal agent';
  const boss = client({ ip: '192.0.2.40' });
  await join(boss, 'boss@example.com', 'raanana', { name: 'Boss Example' });
  r = await boss.req('POST', '/api/member/agent-key', { label: 'Sebastian' });
  const key = r.j.key;
  check(A, 'Boss registers his agent (Sebastian) from his own account; key not active yet', r.status === 200 && /^cga_/.test(key) && r.j.active === false);
  const seb = client({ ip: '192.0.2.41', ua: 'Sebastian/1.0 (python-requests/2.32)', key });
  r = await seb.req('GET', '/api/member/project/raanana');
  check(A, 'agent refused until Boss confirms from his email', r.status === 403, `"${r.j.error}"`);
  const link = (mails().reverse().find((m) => /Confirm your personal agent/.test(m.subject)) || {}).text.match(/https?:\/\/\S+confirm\?token=\w+/)[0];
  await fetch(link, { redirect: 'manual' });
  r = await seb.req('GET', '/api/member/project/raanana');
  check(A, "confirmed agent brings Boss his own Kehilla's group price", r.status === 200 && r.j.project.group_price === SECRET.raanana, `group_price ${r.j.project && r.j.project.group_price}`);
  r = await seb.req('POST', '/api/member/follow', { project: 'raanana' });
  check(A, 'agent follows the project in his Kehilla', r.status === 200);
  r = await seb.req('POST', '/api/member/agent-key', {});
  check(A, 'agent cannot make more agents', r.status === 403);
  const dig = ['rishon-lezion', 'netanya', 'hadera', 'lod', 'tel-aviv', 'jerusalem'];
  const t0 = Date.now(); const dr = [];
  for (const id of dig) { const x = await seb.req('GET', '/api/member/project/' + id); dr.push(`${id}:${x.status}`); if (hasSecret(x.j)) dr.push('LEAK'); if (x.status === 423) break; }
  check(A, 'agent digging through other Kehillot: zero data, account stopped at the 3rd', !dr.includes('LEAK') && dr[dr.length - 1].endsWith(':423'), `${dr.join(' → ')} (${Date.now() - t0} ms)`);
  r = await boss.req('GET', '/api/member/project/raanana');
  const r2 = await seb.req('GET', '/api/member/project/raanana');
  check(A, 'Boss and his agent both stopped until we speak with him', r.status === 423 && r2.status === 423 && r.j.message === r2.j.message, r.j.message);
  await sleep(200);
  const stopAlert = alerts().find((a) => /Account stopped: Boss Example/.test(a.subject));
  check(A, "team alert has Boss's WhatsApp to call him", !!stopAlert && /wa\.me\/\d+/.test(stopAlert.text) && /personal AI agent/.test(stopAlert.text));

  // ---------- D) one IP, many accounts ----------
  const D = 'D · Account farm';
  const accts = []; for (let i = 0; i < 4; i++) { const c = client({ ip: `198.18.0.${i + 1}` }); await join(c, `farmuser${i}@example.com`, 'raanana'); accts.push(c.cookie); }
  const ds = []; for (const ck of accts) { const x = await fetch(BASE + '/api/member/project/raanana', { headers: { cookie: ck, 'user-agent': BROWSER, 'x-forwarded-for': '198.18.9.9' } }); ds.push(x.status); }
  check(D, '4 accounts used from one IP: IP blocked from member data, team alerted', ds[3] === 429 && alerts().some((a) => /IP blocked: 198\.18\.9\.9/.test(a.subject)), ds.join(', '));

  const csv = await (await admin('GET', '/api/admin/security.csv')).text();
  check('Logging', 'every event is in the team security log', /account_stopped/.test(csv) && /hop_blocked/.test(csv) && /blocked_client/.test(csv), `${csv.trim().split('\n').length - 1} events logged`);

  srv.kill();
  fs.writeFileSync(path.join(TMP, 'results.json'), JSON.stringify({ results, alerts: alerts(), csv }, null, 2));
  console.log(`\n${failed ? 'FAILED' : 'PASSED'}: ${results.length - failed}/${results.length} checks. Details: ${path.join(TMP, 'results.json')}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); console.log(out.slice(-3000)); srv.kill(); process.exit(1); });
