'use strict';
/*
 * The Closing Group: community lockdown (Dec 2026).
 *
 * Community information is secret. This module keeps every member's data inside his own Kehilla,
 * caps how often a member can move between Kehillot, stops scrapers and digging agents, and alerts the team.
 *
 *  1. Member data locked per Kehilla: a member (or his agent) gets a project's data only when the project
 *     belongs to the Kehilla he is in now. Never other Kehillot, never in bulk (there is no list endpoint).
 *  2. Kehilla hopping limit: joining a Kehilla and every move after it count as one step. After MAX_SELF_STEPS (2)
 *     the site stops him and asks for his number; the team is alerted and only the team can move him further.
 *  3. Anti-scraping: limits per account, per agent key and per IP; known crawlers and script clients blocked
 *     from member endpoints; fast sequential loads, probing several projects, repeated switching after the limit,
 *     or many accounts from one IP stop the account (or the IP) and alert the team.
 *  4. Personal agents: one confirmed key per member, tied to his account. Same Kehilla and same limits as the
 *     person; stricter speed limit. A stopped account stops its agent too. Nothing reopens until the team unlocks it.
 *
 * Everything is logged in security_events (download: /api/admin/security.csv).
 */
const crypto = require('crypto');

const TALK = 'We would like to speak with you personally. Leave your number and we will call you.';
const TALK_FR = 'Nous aimerions vous parler personnellement. Laissez votre numéro et nous vous appellerons.';

// AI crawlers and script clients: never allowed on member endpoints or the join form (a registered agent key is the only door for agents).
const BAD_UA = /(GPTBot|ChatGPT-User|OAI-SearchBot|ClaudeBot|Claude-Web|anthropic-ai|CCBot|PerplexityBot|Perplexity-User|Bytespider|Google-Extended|GoogleOther|Amazonbot|Applebot-Extended|Diffbot|omgili|meta-externalagent|FacebookBot|cohere-ai|YouBot|ImagesiftBot|Timpibot|PetalBot|DataForSeoBot|scrapy|python-requests|python-urllib|aiohttp|httpx|curl\/|wget|go-http-client|java\/|okhttp|libwww|httpclient|axios|node-fetch|undici|^node$|headless|phantomjs|puppeteer|playwright|selenium)/i;

module.exports = function createGuard(deps) {
  const { db, cfg, sendMail, sendLeadWhatsapp, emailLayout, esc, now, clean, AREAS, loadProjects, sessionMember } = deps;
  const env = process.env;
  const T = {
    maxSteps: Number(env.MAX_SELF_KEHILLA_STEPS || 2),        // join + moves a member may make by himself
    burst: Number(env.MEMBER_BURST_PER_MIN || 20),            // member-data loads per minute that stop a person
    agentBurst: Number(env.AGENT_BURST_PER_MIN || 10),        // ... and an agent
    perMember10: Number(env.MEMBER_PER_10MIN || 60),          // soft limit (429) per account
    perIp10: Number(env.MEMBER_IP_PER_10MIN || 120),          // soft limit (429) per IP
    probe: Number(env.MEMBER_PROBE_LIMIT || 3),               // other / unknown projects asked in 24h that stop the account
    accountsPerIp: Number(env.ACCOUNTS_PER_IP_HOUR || 4),     // different accounts using one IP in an hour
    joinsPerIp: Number(env.NEW_JOINS_PER_IP_HOUR || 3),       // new accounts from one IP in an hour
    formMinMs: Number(env.FORM_MIN_MS || 2500),               // a person needs at least this long to fill the join form
  };

  // ---------- tables ----------
  for (const c of ['locked_at TEXT', 'lock_reason TEXT', 'extra_steps INTEGER NOT NULL DEFAULT 0']) {
    const name = c.split(' ')[0];
    if (!db.prepare("SELECT 1 FROM pragma_table_info('members') WHERE name=?").get(name)) db.exec(`ALTER TABLE members ADD COLUMN ${c}`);
  }
  db.exec(`CREATE TABLE IF NOT EXISTS member_kehillot (
    id INTEGER PRIMARY KEY AUTOINCREMENT, member_id INTEGER NOT NULL, kehilla TEXT NOT NULL, by TEXT NOT NULL, created_at TEXT NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS security_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, member_id INTEGER, via TEXT, ip TEXT, ua TEXT, kind TEXT NOT NULL, detail TEXT
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS agent_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT, member_id INTEGER NOT NULL, key_hash TEXT NOT NULL UNIQUE, label TEXT,
    created_at TEXT NOT NULL, confirm_token TEXT, confirmed_at TEXT, revoked_at TEXT, last_used_at TEXT
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS member_follows (
    member_id INTEGER NOT NULL, project TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (member_id, project)
  )`);
  // Members who joined before this existed: their current Kehilla counts as their first step.
  db.exec(`INSERT INTO member_kehillot (member_id, kehilla, by, created_at)
    SELECT id, area, 'self', created_at FROM members
    WHERE area IS NOT NULL AND area != 'home' AND id NOT IN (SELECT member_id FROM member_kehillot)`);

  const getMember = db.prepare('SELECT * FROM members WHERE id = ?');
  const selfSteps = db.prepare("SELECT COUNT(*) n FROM member_kehillot WHERE member_id=? AND by IN ('self','agent')");
  const addStep = db.prepare('INSERT INTO member_kehillot (member_id, kehilla, by, created_at) VALUES (?,?,?,?)');
  const logStmt = db.prepare('INSERT INTO security_events (created_at, member_id, via, ip, ua, kind, detail) VALUES (?,?,?,?,?,?,?)');
  const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

  function log(kind, req, m, via, detail) {
    logStmt.run(now(), m ? m.id : null, via || null, req ? req.ip : null, req ? clean(req.get('user-agent') || '', 200) : null, kind,
      detail == null ? null : String(detail).slice(0, 500));
  }

  // ---------- in-memory counters (one process) ----------
  const hits = new Map();
  function count(key, windowMs) {
    const t = Date.now();
    const arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
    arr.push(t); hits.set(key, arr);
    return arr.length;
  }
  const sets = new Map(); // key -> Map(value -> ts)
  function distinct(key, value, windowMs) {
    const t = Date.now();
    const s = sets.get(key) || new Map();
    for (const [v, ts] of s) if (t - ts > windowMs) s.delete(v);
    s.set(value, t); sets.set(key, s);
    return s.size;
  }
  const ipBlocked = new Map(); // ip -> until
  setInterval(() => {
    const t = Date.now();
    for (const [k, v] of hits) if (v.every((x) => t - x > 864e5)) hits.delete(k);
    for (const [k, s] of sets) { for (const [v, ts] of s) if (t - ts > 864e5) s.delete(v); if (!s.size) sets.delete(k); }
    for (const [ip, until] of ipBlocked) if (until < t) ipBlocked.delete(ip);
  }, 600e3).unref();

  // ---------- alerts to the team ----------
  const alerted = new Map();
  async function alertTeam(subject, lines, dedupeKey) {
    if (dedupeKey) { const last = alerted.get(dedupeKey) || 0; if (Date.now() - last < 6 * 3600e3) return; alerted.set(dedupeKey, Date.now()); }
    const text = lines.join('\n');
    if (cfg.adminEmail) {
      try { await sendMail(cfg.adminEmail, `SECURITY · ${subject}`, text, emailLayout(`<pre style="font-family:inherit;font-size:15px;line-height:1.6;white-space:pre-wrap">${esc(text)}</pre>`)); }
      catch (e) { console.error('security mail error:', e.message); }
    } else console.log(`[security alert] ${subject}\n${text}\n`);
    try { await sendLeadWhatsapp(`SECURITY · ${subject}\n${text}`); } catch (e) { console.error('security whatsapp error:', e.message); }
  }
  function personLines(m, via) {
    const wa = (m.whatsapp || '').replace(/[^\d]/g, '');
    const steps = db.prepare('SELECT kehilla, by, created_at FROM member_kehillot WHERE member_id=? ORDER BY id').all(m.id);
    return [
      `Name: ${m.full_name || '-'}`,
      `Email: ${m.email}`,
      `WhatsApp: ${m.whatsapp || '-'}${wa ? `  ·  call/write: https://wa.me/${wa}` : ''}`,
      `Kehilla now: ${AREAS[m.area] || m.area || '-'}`,
      `Kehillot so far: ${steps.map((s) => `${AREAS[s.kehilla] || s.kehilla} (${s.by}, ${s.created_at.slice(0, 16).replace('T', ' ')})`).join(' > ') || '-'}`,
      `Acting through: ${via === 'agent' ? 'his registered personal AI agent' : 'his own browser'}`,
    ];
  }

  // ---------- stopping an account ----------
  function lock(m, reason, req, via, detail) {
    const fresh = getMember.get(m.id);
    if (fresh.locked_at) return;
    db.prepare('UPDATE members SET locked_at=?, lock_reason=?, updated_at=? WHERE id=?').run(now(), reason, now(), m.id);
    log('account_stopped', req, m, via, `${reason}${detail ? ': ' + detail : ''}`);
    const recent = db.prepare('SELECT created_at, kind, detail FROM security_events WHERE member_id=? ORDER BY id DESC LIMIT 8').all(m.id);
    alertTeam(`Account stopped: ${m.full_name || m.email}`, [
      `The account was stopped automatically. Nothing reopens until we speak with him.`,
      `Why: ${REASONS[reason] || reason}${detail ? ` (${detail})` : ''}`,
      `IP: ${req ? req.ip : '-'} · Browser/agent: ${req ? clean(req.get('user-agent') || '', 120) : '-'}`,
      '', ...personLines(fresh, via), '',
      'Last events:', ...recent.map((e) => `- ${e.created_at.slice(0, 19).replace('T', ' ')} ${e.kind}${e.detail ? ': ' + e.detail : ''}`), '',
      'Next: call him on WhatsApp — what does he want, what is he checking, what does he prefer to see?',
      'To reopen after the call: POST /api/admin/member/unlock {"email": "..."} (admin password).',
    ]);
  }
  const REASONS = {
    fast_sequential: 'too many member pages loaded too fast (looks like extraction)',
    probing: 'asked for several projects outside his own Kehilla (digging through the site)',
    repeated_switching: 'kept trying to switch Kehilla after the limit',
  };

  // ---------- who is asking: session cookie or registered agent key ----------
  function actor(req) {
    const auth = req.get('authorization') || '';
    const mm = /^Bearer\s+(cga_[a-f0-9]{64})$/.exec(auth);
    if (mm) {
      const k = db.prepare('SELECT * FROM agent_keys WHERE key_hash=?').get(sha(mm[1]));
      if (!k || k.revoked_at) return { error: 401, body: { ok: false, error: 'Unknown or revoked agent key.' } };
      if (!k.confirmed_at) return { error: 403, body: { ok: false, error: 'This agent key is waiting for its person to confirm it by email.' } };
      const m = getMember.get(k.member_id);
      if (!m) return { error: 401, body: { ok: false, error: 'Unknown agent key.' } };
      db.prepare('UPDATE agent_keys SET last_used_at=? WHERE id=?').run(now(), k.id);
      return { m, via: 'agent', keyId: k.id };
    }
    const m = sessionMember(req);
    return m ? { m, via: 'person' } : null;
  }
  const talkBody = (req, extra) => ({ ok: false, talk_to_us: true, message: (req.get('accept-language') || '').startsWith('fr') ? TALK_FR : TALK, ...extra });

  // Middleware for every member endpoint. Order: crawler/script block, IP block, identity, lock, limits.
  function member({ allowLocked = false, counts = true } = {}) {
    return (req, res, next) => {
      res.set('Cache-Control', 'no-store');
      const bearer = /^Bearer\s+cga_/.test(req.get('authorization') || '');
      const ua = req.get('user-agent') || '';
      if (!bearer && (!ua || BAD_UA.test(ua))) { log('blocked_client', req, null, null, req.path); return res.status(403).json({ ok: false, error: 'Not available.' }); }
      const until = ipBlocked.get(req.ip);
      if (until && until > Date.now()) return res.status(429).json({ ok: false, error: 'Too many requests.' });
      const a = actor(req);
      if (a && a.error) { log('bad_agent_key', req, null, 'agent', a.body.error); return res.status(a.error).json(a.body); }
      if (!a) {
        if (count('anon:' + req.ip, 10 * 60e3) > 30) { log('rate_limited_anon', req, null, null, req.path); return res.status(429).json({ ok: false, error: 'Too many requests.' }); }
        return res.status(401).json({ ok: false, member: false });
      }
      const { m, via } = a;
      req.cg = a;
      if (m.locked_at && !allowLocked) return res.status(423).json(talkBody(req, { locked: true }));
      if (!counts) return next();

      // Many different accounts from one IP: account farming. Block the IP from member data and alert.
      if (distinct('acct:' + req.ip, m.id, 3600e3) >= T.accountsPerIp) {
        ipBlocked.set(req.ip, Date.now() + 3600e3);
        log('ip_blocked', req, m, via, `${T.accountsPerIp}+ accounts from one IP in an hour`);
        alertTeam(`IP blocked: ${req.ip}`, [`${T.accountsPerIp} or more different member accounts used member pages from one IP within an hour.`,
          'Member data is blocked for this IP for one hour. Latest account:', ...personLines(m, via)], 'ip:' + req.ip);
        return res.status(429).json({ ok: false, error: 'Too many requests.' });
      }
      // Fast sequential loads stop the account (stricter for agents).
      const perMin = count('min:' + m.id, 60e3);
      if (perMin > (via === 'agent' ? T.agentBurst : T.burst)) { lock(m, 'fast_sequential', req, via, `${perMin} loads in one minute`); return res.status(423).json(talkBody(req, { locked: true })); }
      if (count('m10:' + m.id, 10 * 60e3) > T.perMember10 || count('ip10:' + req.ip, 10 * 60e3) > T.perIp10) {
        log('rate_limited', req, m, via, req.path); return res.status(429).json({ ok: false, error: 'Too many requests. Please slow down.' });
      }
      next();
    };
  }

  const projectKehilla = (id, p) => (p && p.kehilla) || id;

  // A project's data, only for its own Kehilla. Asking for others (or ids that don't exist) is counted; a few stops the account.
  function projectFor(req, res) {
    const { m, via } = req.cg;
    const id = clean(req.params.id, 60).toLowerCase();
    const p = loadProjects()[id];
    const own = p && !id.startsWith('_') && projectKehilla(id, p) === m.area;
    if (!own) {
      const n = distinct('probe:' + m.id, id, 864e5);
      log(p ? 'other_kehilla' : 'unknown_project', req, m, via, id);
      if (n >= T.probe) { lock(m, 'probing', req, via, `${n} projects outside his Kehilla in 24h`); return res.status(423).json(talkBody(req, { locked: true })); }
      return res.status(403).json({ ok: false, member: true, other_kehilla: !!p, kehilla: m.area,
        error: "This information is only for this project's Kehilla (community) members." });
    }
    db.prepare('INSERT INTO member_views (member_id, project, created_at) VALUES (?,?,?)').run(m.id, id + (via === 'agent' ? ' (agent)' : ''), now());
    const { kehilla, ...data } = p; // eslint-disable-line no-unused-vars
    res.json({ ok: true, member: true, name: (m.full_name || '').split(' ')[0], kehilla: m.area, project: data });
  }

  // Joining or moving to a Kehilla. Returns { ok } or { ok:false, status, body }.
  function moveTo(m, kehilla, by, req) {
    if (!Object.prototype.hasOwnProperty.call(AREAS, kehilla) || kehilla === 'home') return { ok: false, status: 400, body: { ok: false, error: 'Unknown Kehilla.' } };
    if (m.locked_at) return { ok: false, status: 423, body: talkBody(req, { locked: true }) };
    if (m.area === kehilla) return { ok: true, same: true };
    if (by !== 'team') {
      const used = selfSteps.get(m.id).n;
      if (used >= T.maxSteps + (m.extra_steps || 0)) {
        const blocked = count('hop:' + m.id, 864e5);
        log('hop_blocked', req, m, by === 'agent' ? 'agent' : 'person', `wanted ${kehilla} (step ${used + 1})`);
        if (blocked >= 2) { lock(m, 'repeated_switching', req, by === 'agent' ? 'agent' : 'person', `wanted ${kehilla}`); return { ok: false, status: 423, body: talkBody(req, { locked: true }) }; }
        alertTeam(`Kehilla limit reached: ${m.full_name || m.email}`, [
          `He tried to join a third Kehilla (${AREAS[kehilla] || kehilla}). The site stopped him and asked for his number.`,
          '', ...personLines(m, by === 'agent' ? 'agent' : 'person'), '',
          'Next: call him — what does he want, what is he checking, what does he prefer to see?',
          'To move him: POST /api/admin/member/move {"email": "...", "kehilla": "..."} (admin password).',
        ], 'hop:' + m.id);
        return { ok: false, status: 403, body: talkBody(req, { limit: true }) };
      }
    }
    addStep.run(m.id, kehilla, by, now());
    db.prepare('UPDATE members SET area=?, updated_at=? WHERE id=?').run(kehilla, now(), m.id);
    log('kehilla_joined', req, m, by, `${m.area || '-'} > ${kehilla}`);
    return { ok: true };
  }

  // ---------- join form: bot checks ----------
  const formKey = crypto.createHash('sha256').update('form:' + (cfg.sessionSecret || deps.sessionKey || '')).digest();
  const formSign = (v) => crypto.createHmac('sha256', formKey).update(v).digest('base64url');
  function formToken() { const v = String(Date.now()); return `${v}.${formSign(v)}`; }
  function checkJoin(req, isNew) {
    const ua = req.get('user-agent') || '';
    if (!ua || BAD_UA.test(ua)) { log('blocked_client', req, null, null, 'join'); return 'Not available.'; }
    const ft = clean((req.body || {}).ft, 80).split('.');
    const ok = ft.length === 2 && ft[1].length === formSign(ft[0]).length && crypto.timingSafeEqual(Buffer.from(ft[1]), Buffer.from(formSign(ft[0])));
    const age = Date.now() - Number(ft[0]);
    if (!ok || age < T.formMinMs || age > 3 * 3600e3) { log('join_bot_check', req, null, null, ok ? `form filled in ${age} ms` : 'no form token'); return 'Please reload the page and try again.'; }
    if (isNew && count('newjoin:' + req.ip, 3600e3) > T.joinsPerIp) {
      log('join_flood', req, null, null, `more than ${T.joinsPerIp} new accounts from one IP in an hour`);
      alertTeam(`Mass sign-up attempt from ${req.ip}`, [`More than ${T.joinsPerIp} new accounts from one IP within an hour. Further sign-ups from it are refused for now.`], 'join:' + req.ip);
      return 'Too many sign-ups from this connection. Please try again later.';
    }
    return null;
  }

  // ---------- routes ----------
  function routes(app, { isAdmin, sendCsv, findByEmail }) {
    app.get('/api/form-token', (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ ft: formToken() }); });

    app.get('/api/member/me', member({ allowLocked: true, counts: false }), (req, res) => {
      const { m, via } = req.cg;
      res.json({ member: true, via, name: (m.full_name || '').split(' ')[0], area: m.area, locked: !!m.locked_at,
        steps_left: Math.max(0, T.maxSteps + (m.extra_steps || 0) - selfSteps.get(m.id).n), ...(m.locked_at ? { message: TALK } : {}) });
    });

    app.get('/api/member/project/:id', member(), projectFor);

    app.post('/api/member/kehilla', member(), (req, res) => {
      const { m, via } = req.cg;
      const r = moveTo(m, clean((req.body || {}).kehilla, 40), via === 'agent' ? 'agent' : 'self', req);
      if (!r.ok) return res.status(r.status).json(r.body);
      res.json({ ok: true, kehilla: clean(req.body.kehilla, 40), steps_left: Math.max(0, T.maxSteps + (m.extra_steps || 0) - selfSteps.get(m.id).n) });
    });

    app.post('/api/member/follow', member(), (req, res) => {
      const { m } = req.cg;
      const id = clean((req.body || {}).project, 60).toLowerCase();
      const p = loadProjects()[id];
      if (!p || projectKehilla(id, p) !== m.area) return res.status(403).json({ ok: false, error: "You can follow projects in your own Kehilla (community) only." });
      db.prepare('INSERT OR IGNORE INTO member_follows (member_id, project, created_at) VALUES (?,?,?)').run(m.id, id, now());
      res.json({ ok: true, following: id });
    });

    // "Leave your number and we will call you" — works for stopped accounts too.
    app.post('/api/member/callback', member({ allowLocked: true, counts: false }), (req, res) => {
      const { m, via } = req.cg;
      if (count('cb:' + m.id, 3600e3) > 3) return res.status(429).json({ ok: false, error: 'We have your request. We will call you.' });
      const b = req.body || {};
      const phone = clean(b.whatsapp, 40) || m.whatsapp;
      log('callback_requested', req, m, via, `${phone} ${clean(b.note, 300)}`);
      alertTeam(`Call back: ${m.full_name || m.email}`, [`He left his number after being stopped${m.locked_at ? ' (account stopped)' : ' (Kehilla limit)'}.`,
        `Number to call: ${phone || '-'}`, `His note: ${clean(b.note, 300) || '-'}`, '', ...personLines(m, via)]);
      res.json({ ok: true, message: 'Thank you. We will call you.' });
    });

    // Personal agent: one key per person. The key works only after the person confirms it from his email.
    app.post('/api/member/agent-key', member({ counts: false }), (req, res) => {
      const { m, via } = req.cg;
      if (via === 'agent') return res.status(403).json({ ok: false, error: 'An agent cannot create agent keys. The person does this himself.' });
      if (!m.whatsapp) return res.status(400).json({ ok: false, error: 'A WhatsApp number is required before an agent can act for you.' });
      if (count('ak:' + m.id, 864e5) > 3) return res.status(429).json({ ok: false, error: 'Too many agent keys today.' });
      const key = 'cga_' + crypto.randomBytes(32).toString('hex');
      const confirm = crypto.randomBytes(24).toString('hex');
      db.prepare('UPDATE agent_keys SET revoked_at=? WHERE member_id=? AND revoked_at IS NULL').run(now(), m.id); // one person, one agent
      db.prepare('INSERT INTO agent_keys (member_id, key_hash, label, created_at, confirm_token) VALUES (?,?,?,?,?)')
        .run(m.id, sha(key), clean((req.body || {}).label, 60) || 'Personal agent', now(), confirm);
      log('agent_key_created', req, m, via, clean((req.body || {}).label, 60));
      const link = `${cfg.siteUrl}/api/member/agent-key/confirm?token=${confirm}`;
      sendMail(m.email, 'Confirm your personal agent · The Closing Group',
        `Someone (we hope you) asked to let a personal AI agent use The Closing Group for you.\nConfirm: ${link}\n\nThe agent sees only your own Kehilla (community). If this wasn't you, ignore this email.`,
        emailLayout(`<p style="font-size:17px;line-height:1.5">Confirm that your personal AI agent may use The Closing Group for you. It sees only your own Kehilla (community).</p>
<p><a href="${link}" style="display:inline-block;background:#D4AF37;color:#0A0A0A;text-decoration:none;padding:14px 26px;border-radius:999px;font-weight:700">Confirm my agent</a></p>
<p style="font-size:14px;color:#6E6E73">Didn't ask for this? Ignore this email and nothing happens.</p>`)).catch((e) => console.error('agent key mail error:', e.message));
      res.json({ ok: true, key, active: false, note: 'Shown once. It works after you confirm the email we just sent.' });
    });
    app.get('/api/member/agent-key/confirm', (req, res) => {
      const t = clean(req.query.token, 64);
      const k = t && db.prepare('SELECT * FROM agent_keys WHERE confirm_token=? AND revoked_at IS NULL').get(t);
      if (!k || Date.now() - Date.parse(k.created_at) > 24 * 3600e3) return res.redirect(302, '/?agent=expired');
      db.prepare('UPDATE agent_keys SET confirmed_at=?, confirm_token=NULL WHERE id=?').run(now(), k.id);
      log('agent_key_confirmed', req, getMember.get(k.member_id), 'person');
      res.redirect(302, '/?agent=confirmed');
    });
    app.delete('/api/member/agent-key', member({ allowLocked: true, counts: false }), (req, res) => {
      db.prepare('UPDATE agent_keys SET revoked_at=? WHERE member_id=? AND revoked_at IS NULL').run(now(), req.cg.m.id);
      res.json({ ok: true });
    });

    // ---------- team only ----------
    const admin = (req, res, next) => { if (!isAdmin(req)) { res.set('WWW-Authenticate', 'Basic realm="The Closing Group"'); return res.status(401).send('Login required'); } next(); };
    app.post('/api/admin/member/unlock', admin, (req, res) => {
      const m = findByEmail.get(clean((req.body || {}).email, 254).toLowerCase());
      if (!m) return res.status(404).json({ ok: false });
      db.prepare('UPDATE members SET locked_at=NULL, lock_reason=NULL, updated_at=? WHERE id=?').run(now(), m.id);
      hits.delete('min:' + m.id); hits.delete('hop:' + m.id); sets.delete('probe:' + m.id);
      log('account_reopened', req, m, 'team');
      res.json({ ok: true });
    });
    app.post('/api/admin/member/move', admin, (req, res) => {
      const b = req.body || {};
      const m = findByEmail.get(clean(b.email, 254).toLowerCase());
      if (!m) return res.status(404).json({ ok: false });
      if (Number(b.extra_steps) >= 0) db.prepare('UPDATE members SET extra_steps=? WHERE id=?').run(Math.min(10, Number(b.extra_steps)), m.id);
      if (!b.kehilla) return res.json({ ok: true });
      const r = moveTo({ ...m, locked_at: null }, clean(b.kehilla, 40), 'team', req);
      if (!r.ok) return res.status(r.status).json(r.body);
      res.json({ ok: true });
    });
    app.get('/api/admin/security.csv', admin, (req, res) => {
      const cols = ['created_at', 'kind', 'detail', 'via', 'full_name', 'email', 'whatsapp', 'area', 'ip', 'ua'];
      sendCsv(res, 'security.csv', cols, db.prepare(`SELECT e.created_at, e.kind, e.detail, e.via, m.full_name, m.email, m.whatsapp, m.area, e.ip, e.ua
        FROM security_events e LEFT JOIN members m ON m.id = e.member_id ORDER BY e.id DESC LIMIT 5000`).all());
    });
  }

  // Never indexed, never cached by anyone in between.
  function headers(req, res, next) { res.set('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet'); next(); }

  return { headers, routes, moveTo, checkJoin, member, log, alertTeam, TALK, T };
};
