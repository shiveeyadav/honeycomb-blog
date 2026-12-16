// Honeycomb — a Hive.blog-style blogging community with a rewards economy (points only, no real crypto).
// Zero dependencies (Node 18+). Data lives in DATA_DIR/db.json.
//  - Posts (markdown) and threaded comments, tags, communities (subscribe, moderators, pin, mute)
//  - Upvotes/downvotes with a weight slider; voting mana recharges 0→100% over 5 days, a 100% vote uses 1/50 of it,
//    downvotes have their own mana (25% of upvote mana)
//  - Pending payout for 7 days, then 50% to the author (half Honey Power, half Honey Dollars) and 50% to curators
//  - Wallet: HONEY, Honey Power (power up instantly, power down in 13 weekly parts), Honey Dollars, savings, transfers with memo
//  - Reputation, follow / mute, reblogs, feeds (trending, hot, new, my feed), notifications, search
const http = require('http'), crypto = require('crypto'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const PORT = process.env.PORT || 3000, DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data'), PUB = path.join(__dirname, 'public');
const DAY = 864e5, PAYOUT_MS = +(process.env.PAYOUT_DAYS || 7) * DAY, MANA_REGEN = 5 * DAY, POWER_DOWN_WEEKS = 13, WEEK = 7 * DAY;
const VALUE = +(process.env.RSHARE_VALUE || 0.004);   // Honey Dollars paid per reward share
const START_POWER = +(process.env.START_POWER || 50); // new accounts get some Honey Power so their votes count
const SAVINGS_APR = 0.15, SAVINGS_WAIT = 3 * DAY;
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_FILE = path.join(DATA_DIR, 'db.json');
let db = { users: {}, sessions: {}, posts: {}, communities: {}, transfers: [], seq: 0 };
try { db = { ...db, ...JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) }; } catch (_) {}
let saveT; const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { fs.writeFileSync(DB_FILE + '.tmp', JSON.stringify(db)); fs.renameSync(DB_FILE + '.tmp', DB_FILE); }, 150); };
const hash = (pw, salt = crypto.randomBytes(16).toString('hex')) => salt + ':' + crypto.scryptSync(pw, salt, 32).toString('hex');
const checkPw = (pw, h) => { const [salt, x] = String(h).split(':'); const y = crypto.scryptSync(pw, salt, 32).toString('hex'); return x && x.length === y.length && crypto.timingSafeEqual(Buffer.from(x, 'hex'), Buffer.from(y, 'hex')); };
const id = (n = 8) => crypto.randomBytes(n).toString('base64url');
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n);
const r3 = n => Math.round(n * 1000) / 1000;
const slugify = s => clean(s, 120).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'post';
const tagOk = t => /^[a-z0-9][a-z0-9-]{0,23}$/.test(t);

// ---------- mana, reputation ----------
function mana(u, kind = 'up') {
  const k = kind === 'down' ? 'dmana' : 'mana', max = 1;
  const m = u[k] || { v: max, t: Date.now() }, now = Date.now();
  return Math.min(max, m.v + (now - m.t) / MANA_REGEN);
}
function useMana(u, kind, amount) { const k = kind === 'down' ? 'dmana' : 'mana'; u[k] = { v: Math.max(0, mana(u, kind) - amount), t: Date.now() }; }
const effPower = u => Math.max(0, (u.power || 0) - (u.pd ? u.pd.left : 0) + 0); // Honey Power that still votes
// reputation like Hive: starts at 25 and grows with the log of rewards shares received
const rep = u => { const r = u.repRaw || 0; if (!r) return 25; const s = Math.sign(r), l = Math.log10(Math.abs(r) * 1e6 + 1); return Math.max(-25, Math.round((25 + s * Math.max(0, l - 6) * 9) * 10) / 10); };
const userPub = (u, me) => ({ name: u.name, display: u.display || u.name, about: u.about || '', location: u.location || '', website: u.website || '', cover: u.cover || '', avatar: u.avatar || '', hue: u.hue,
  rep: Math.floor(rep(u)), created: u.created, followers: Object.values(db.users).filter(x => (x.follows || []).includes(u.name)).length, following: (u.follows || []).length,
  posts: Object.values(db.posts).filter(p => p.author === u.name && !p.parent && !p.deleted).length, iFollow: !!(me && (me.follows || []).includes(u.name)), iMute: !!(me && (me.mutes || []).includes(u.name)),
  power: r3(u.power || 0), demo: !!u.demo });

// ---------- posts ----------
const rsharesOf = p => (p.votes || []).reduce((n, v) => n + v.rs, 0);
const payoutOf = p => p.paid ? p.paid.total : Math.max(0, rsharesOf(p)) * VALUE * (p.payout === 'decline' ? 0 : 1);
const children = pid => Object.values(db.posts).filter(x => x.parent === pid && !x.deleted);
const countReplies = pid => children(pid).reduce((n, c) => n + 1 + countReplies(c.id), 0);
const rootOf = p => { let x = p; while (x && x.parent) x = db.posts[x.parent]; return x; };
function excerpt(body, n = 220) { return String(body || '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s*([-*+]|\d+[.)])\s+/gm, '').replace(/[#>*_`~|]+/g, '').replace(/^-{3,}$/gm, '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, n); }
function firstImage(body) { const m = String(body || '').match(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/) || String(body || '').match(/(https?:\/\/\S+\.(?:png|jpe?g|gif|webp))(?:\s|$)/i); return m ? m[1] : null; }
function postPub(p, me, full) {
  const a = db.users[p.author] || {}, root = rootOf(p), up = (p.votes || []).filter(v => v.rs > 0), down = (p.votes || []).filter(v => v.rs < 0);
  const my = me ? (p.votes || []).find(v => v.voter === me.name) : null;
  return { id: p.id, author: p.author, authorRep: Math.floor(rep(a)), authorHue: a.hue, authorAvatar: a.avatar || '', permlink: p.permlink, title: p.title, parent: p.parent || null, root: root ? root.id : p.id, rootTitle: p.parent && root ? root.title : undefined,
    rootAuthor: p.parent && root ? root.author : undefined, rootPermlink: p.parent && root ? root.permlink : undefined,
    body: full ? p.body : undefined, excerpt: excerpt(p.body), image: firstImage(p.body), tags: p.tags || [], community: p.community || null, communityTitle: p.community && db.communities[p.community] ? db.communities[p.community].title : null,
    created: p.created, edited: p.edited || null, payout: r3(payoutOf(p)), payoutAt: p.created + PAYOUT_MS, paid: p.paid ? { author: p.paid.author, curators: p.paid.curators, total: p.paid.total } : null, payoutType: p.payout || '50',
    votes: up.length, downvotes: down.length, myVote: my ? Math.round(my.weight * 100) : 0, replies: countReplies(p.id), reblogs: (p.reblogs || []).length, reblogged: !!(me && (p.reblogs || []).includes(me.name)),
    pinned: !!p.pinned, muted: !!p.muted, deleted: !!p.deleted, depth: p.depth || 0,
    voters: full ? (p.votes || []).slice().sort((x, y) => Math.abs(y.rs) - Math.abs(x.rs)).slice(0, 50).map(v => ({ voter: v.voter, pct: Math.round(v.weight * 100), value: r3(v.rs * VALUE) })) : undefined };
}
function score(p, kind) {
  const rs = Math.max(0, rsharesOf(p)), age = (Date.now() - p.created) / 3.6e6;
  if (kind === 'hot') return Math.log10(rs + 1) * 2 + (p.votes || []).length * .4 + countReplies(p.id) * .3 - age / 12;
  return rs / Math.pow(age + 2, 0.8); // trending: rewards over age
}
function notify(to, n) { const u = db.users[to]; if (!u || (n.from && (u.mutes || []).includes(n.from))) return; (u.notes = u.notes || []).unshift({ id: id(5), at: Date.now(), read: false, ...n }); u.notes = u.notes.slice(0, 100); }
function mentions(text, from, pid) { const seen = new Set(); for (const m of String(text).matchAll(/(^|[^\w/@])@([a-z0-9][a-z0-9.-]{2,15})/g)) { const n = m[2]; if (n !== from && db.users[n] && !seen.has(n)) { seen.add(n); notify(n, { type: 'mention', from, post: pid }); } } }

// ---------- rewards: pay out posts that are 7 days old ----------
function payouts() {
  const now = Date.now(); let changed = false;
  for (const p of Object.values(db.posts)) {
    if (p.paid || p.deleted || now < p.created + PAYOUT_MS) continue;
    const rs = rsharesOf(p), total = p.payout === 'decline' ? 0 : Math.max(0, rs) * VALUE;
    const ups = (p.votes || []).filter(v => v.rs > 0), upSum = ups.reduce((n, v) => n + v.rs, 0);
    const authorPart = total / 2, curPart = total - authorPart, a = db.users[p.author];
    const paid = { total: r3(total), author: r3(authorPart), curators: r3(curPart), at: now };
    if (a && authorPart > 0) {
      if (p.payout === '100') a.power = r3((a.power || 0) + authorPart); else { a.power = r3((a.power || 0) + authorPart / 2); a.dollars = r3((a.dollars || 0) + authorPart / 2); }
      (a.rewards = a.rewards || []).unshift({ at: now, kind: 'author', post: p.id, amount: r3(authorPart) }); notify(a.name, { type: 'payout', post: p.id, amount: r3(authorPart) });
    }
    for (const v of ups) { const u = db.users[v.voter]; if (!u || !upSum) continue; const amt = curPart * v.rs / upSum; u.power = r3((u.power || 0) + amt); (u.rewards = u.rewards || []).unshift({ at: now, kind: 'curation', post: p.id, amount: r3(amt) }); u.rewards = u.rewards.slice(0, 200); }
    p.paid = paid; changed = true;
  }
  // power downs: one part every week
  for (const u of Object.values(db.users)) {
    if (!u.pd) continue;
    while (u.pd && now >= u.pd.next) { const part = Math.min(u.pd.left, u.pd.part); u.power = r3((u.power || 0) - part); u.honey = r3((u.honey || 0) + part); u.pd.left = r3(u.pd.left - part); u.pd.next += WEEK; changed = true;
      (u.history = u.history || []).unshift({ at: now, text: `Power down: ${part.toFixed(3)} Honey Power → HONEY` }); if (u.pd.left <= 0.0005) u.pd = null; }
  }
  // savings withdrawals finish after 3 days
  for (const u of Object.values(db.users)) for (const w of (u.withdraws || [])) if (!w.done && now >= w.at) { w.done = true; u.dollars = r3((u.dollars || 0) + w.amount); changed = true; (u.history = u.history || []).unshift({ at: now, text: `Savings withdrawal of ${w.amount.toFixed(3)} HD arrived` }); }
  if (changed) save();
}
setInterval(payouts, 60e3);
function interest(u) { // savings interest accrues continuously, claimed on every savings view
  if (!u.savings) return; const now = Date.now(), dt = now - (u.savingsAt || now); if (dt <= 0) { u.savingsAt = now; return; }
  const add = u.savings * SAVINGS_APR * dt / (365 * DAY); if (add >= 0.001) { u.savings = r3(u.savings + add); u.savingsAt = now; }
}

// ---------- demo content (clearly labelled) ----------
if (process.env.SEED_DEMO && !Object.values(db.users).some(u => u.demo)) {
  const mk = (name, display, about) => { db.users[name] = { name, display, about, pw: hash(id(12)), created: Date.now() - 30 * DAY, hue: Math.floor(Math.random() * 360), power: 400 + Math.random() * 600, honey: 20, dollars: 5, demo: true }; };
  mk('demo-bee', 'Bea (demo)', 'Demo account: photography and travel.'); mk('demo-maker', 'Max (demo)', 'Demo account: DIY, woodworking and tools.'); mk('demo-chef', 'Chen (demo)', 'Demo account: home cooking.');
  db.communities['hc-100001'] = { id: 'hc-100001', title: 'Photography Lovers', about: 'Share your photos, tips and gear.', rules: 'Your own photos only.\nTell us where it was taken.', owner: 'demo-bee', mods: ['demo-bee'], subs: ['demo-bee', 'demo-maker'], created: Date.now() - 20 * DAY, hue: 30 };
  db.communities['hc-100002'] = { id: 'hc-100002', title: 'Kitchen Stories', about: 'Recipes and food stories from home kitchens.', rules: 'Include the recipe.', owner: 'demo-chef', mods: ['demo-chef'], subs: ['demo-chef'], created: Date.now() - 20 * DAY, hue: 120 };
  const post = (author, title, body, tags, community, daysAgo) => { const p = { id: id(7), author, permlink: slugify(title) + '-' + id(3).toLowerCase(), title, body, tags, community, created: Date.now() - daysAgo * DAY, votes: [], depth: 0, payout: '50', demo: true }; db.posts[p.id] = p; return p; };
  const a = post('demo-bee', 'Sunrise over the hills (demo post)', 'This is a **demo post** so the site is not empty.\n\nMorning light makes everything look gold. A few tips:\n\n- Get there 30 minutes before sunrise\n- Use a tripod\n- Shoot towards the light *and* away from it\n\n> The best camera is the one you have with you.', ['photography', 'travel', 'demo'], 'hc-100001', 1);
  post('demo-chef', 'Five-minute garlic noodles (demo post)', 'A **demo post**.\n\n## Ingredients\n\n1. Noodles\n2. 4 cloves garlic\n3. Soy sauce, butter, chilli\n\n## Steps\n\nBoil noodles. Fry garlic in butter until golden, add soy and chilli, toss. Done!', ['food', 'recipe', 'demo'], 'hc-100002', 2);
  post('demo-maker', 'My first wooden stool (demo post)', 'A **demo post**.\n\nThree legs are easier than four: it never wobbles. I used pine, glue and dowels.\n\n```\ncut list: 3 legs x 45 cm, seat 30 cm round\n```', ['diy', 'woodworking', 'demo'], null, 3);
  for (const [v, w] of [['demo-maker', 1], ['demo-chef', .5]]) a.votes.push({ voter: v, weight: w, rs: r3(db.users[v].power * w * 0.02 * 50 * 0.2), at: Date.now() - DAY / 2 });
  save();
}

// ---------- http ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.xml': 'application/xml' };
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const userOf = req => { const t = (req.headers.authorization || '').replace(/^Bearer /, ''); const n = db.sessions[t]; return n && db.users[n] ? db.users[n] : null; };
async function body(req) { const ch = []; let n = 0; for await (const c of req) { n += c.length; if (n > 3e5) throw new Error('too big'); ch.push(c); } try { return JSON.parse(Buffer.concat(ch).toString() || '{}'); } catch { return {}; } }
const rate = new Map(); const limited = (key, max, ms) => { const a = (rate.get(key) || []).filter(t => Date.now() - t < ms); if (a.length >= max) return true; a.push(Date.now()); rate.set(key, a); return false; };
const meOut = u => ({ name: u.name, display: u.display || u.name, hue: u.hue, avatar: u.avatar || '', rep: Math.floor(rep(u)), mana: Math.round(mana(u) * 1000) / 10, dmana: Math.round(mana(u, 'down') * 1000) / 10,
  power: r3(u.power || 0), honey: r3(u.honey || 0), dollars: r3(u.dollars || 0), unread: (u.notes || []).filter(n => !n.read).length, subs: Object.values(db.communities).filter(c => c.subs.includes(u.name)).map(c => ({ id: c.id, title: c.title, hue: c.hue })),
  voteValue: r3(effPower(u) * mana(u) * 0.02 * 50 * VALUE) });
function feedList(kind, opts, me) {
  let list = Object.values(db.posts).filter(p => !p.parent && !p.deleted);
  if (opts.tag) list = list.filter(p => (p.tags || []).includes(opts.tag));
  if (opts.community) list = list.filter(p => p.community === opts.community && (!p.muted || (me && (db.communities[p.community].mods || []).includes(me.name))));
  else list = list.filter(p => !p.muted);
  if (me && !opts.author) list = list.filter(p => !(me.mutes || []).includes(p.author));
  if (kind === 'feed' && me) { const f = me.follows || []; list = Object.values(db.posts).filter(p => !p.parent && !p.deleted && (f.includes(p.author) || (p.reblogs || []).some(r => f.includes(r)))); }
  if (kind === 'trending') list.sort((a, b) => score(b, 'trending') - score(a, 'trending'));
  else if (kind === 'hot') list.sort((a, b) => score(b, 'hot') - score(a, 'hot'));
  else if (kind === 'payout') list = list.filter(p => !p.paid).sort((a, b) => payoutOf(b) - payoutOf(a));
  else list.sort((a, b) => b.created - a.created);
  if (opts.community && kind !== 'payout') list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
  return list;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), p = url.pathname;
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  try {
    if (p.startsWith('/api/')) {
      payouts();
      const me = userOf(req), b = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? await body(req) : {};
      const M = (method, re) => req.method === method && (typeof re === 'string' ? p === re : p.match(re)); let m;
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0];
      if (M('GET', '/api/info')) return send(res, 200, { payoutDays: PAYOUT_MS / DAY, value: VALUE, startPower: START_POWER, savingsApr: SAVINGS_APR, powerDownWeeks: POWER_DOWN_WEEKS });
      // ----- accounts
      if (M('POST', '/api/register') || M('POST', '/api/login')) {
        if (limited('auth:' + ip, 25, 6e5)) return send(res, 429, { error: 'Too many tries. Wait a few minutes.' });
        const name = clean(b.name, 16).toLowerCase(), pw = String(b.password || '');
        if (!/^[a-z][a-z0-9-]{2,15}$/.test(name)) return send(res, 400, { error: 'Account name: 3–16 lowercase letters, numbers or dashes, starting with a letter.' });
        if (pw.length < 8) return send(res, 400, { error: 'Password: at least 8 characters.' });
        if (p === '/api/register') { if (db.users[name]) return send(res, 409, { error: 'That account name is taken.' }); db.users[name] = { name, display: clean(b.display, 40) || name, pw: hash(pw), created: Date.now(), hue: Math.floor(Math.random() * 360), power: START_POWER, honey: 0, dollars: 0 };
          (db.users[name].history = []).unshift({ at: Date.now(), text: `Welcome! You got ${START_POWER} Honey Power to start voting.` }); }
        else if (!db.users[name] || db.users[name].demo || !checkPw(pw, db.users[name].pw)) return send(res, 401, { error: 'Wrong account name or password.' });
        const tok = id(24); db.sessions[tok] = name; save(); return send(res, 200, { token: tok, me: meOut(db.users[name]) });
      }
      // ----- public reads
      if (M('GET', /^\/api\/feed\/(trending|hot|created|payout|feed)$/)) {
        const kind = p.split('/').pop(); if (kind === 'feed' && !me) return send(res, 401, { error: 'Log in to see your feed.' });
        const tag = clean(url.searchParams.get('tag'), 24).toLowerCase(), community = url.searchParams.get('community'), off = Math.max(0, +url.searchParams.get('offset') || 0);
        if (community && !db.communities[community]) return send(res, 404, { error: 'Community not found' });
        const list = feedList(kind, { tag, community }, me);
        return send(res, 200, { posts: list.slice(off, off + 20).map(x => ({ ...postPub(x, me), rebloggedBy: kind === 'feed' && me && !(me.follows || []).includes(x.author) ? (x.reblogs || []).find(r => (me.follows || []).includes(r)) : undefined })), more: list.length > off + 20 });
      }
      if (M('GET', /^\/api\/post\/([\w-]+)$/)) {
        const id0 = p.split('/').pop(), x = db.posts[id0] || Object.values(db.posts).find(q => q.permlink === id0); if (!x || x.deleted) return send(res, 404, { error: 'Post not found' });
        const tree = q => ({ ...postPub(q, me, true), children: children(q.id).sort((a, b) => rsharesOf(b) - rsharesOf(a) || a.created - b.created).map(tree) });
        const c = x.community && db.communities[x.community];
        return send(res, 200, { post: tree(x), community: c ? { id: c.id, title: c.title, hue: c.hue, mod: !!(me && c.mods.includes(me.name)) } : null, author: userPub(db.users[x.author] || { name: x.author }, me) });
      }
      if (M('GET', /^\/api\/user\/([a-z0-9-]+)$/)) {
        const u = db.users[p.split('/').pop()]; if (!u) return send(res, 404, { error: 'Account not found' });
        const tab = url.searchParams.get('tab') || 'blog'; let list;
        if (tab === 'posts') list = Object.values(db.posts).filter(q => q.author === u.name && !q.parent && !q.deleted).sort((a, b) => b.created - a.created);
        else if (tab === 'comments') list = Object.values(db.posts).filter(q => q.author === u.name && q.parent && !q.deleted).sort((a, b) => b.created - a.created);
        else if (tab === 'replies') list = Object.values(db.posts).filter(q => q.parent && !q.deleted && db.posts[q.parent] && db.posts[q.parent].author === u.name && q.author !== u.name).sort((a, b) => b.created - a.created);
        else list = Object.values(db.posts).filter(q => !q.parent && !q.deleted && (q.author === u.name || (q.reblogs || []).includes(u.name))).sort((a, b) => (b.reblogAt && b.reblogAt[u.name] || b.created) - (a.reblogAt && a.reblogAt[u.name] || a.created));
        return send(res, 200, { user: userPub(u, me), posts: list.slice(0, 50).map(q => ({ ...postPub(q, me), rebloggedBy: tab === 'blog' && q.author !== u.name ? u.name : undefined })) });
      }
      if (M('GET', /^\/api\/user\/([a-z0-9-]+)\/(followers|following)$/)) {
        const [, , , n, kind] = p.split('/'), u = db.users[n]; if (!u) return send(res, 404, { error: 'Account not found' });
        const list = kind === 'following' ? (u.follows || []) : Object.values(db.users).filter(x => (x.follows || []).includes(n)).map(x => x.name);
        return send(res, 200, { users: list.map(k => db.users[k]).filter(Boolean).map(x => userPub(x, me)) });
      }
      if (M('GET', /^\/api\/wallet\/([a-z0-9-]+)$/)) {
        const u = db.users[p.split('/').pop()]; if (!u) return send(res, 404, { error: 'Account not found' }); interest(u);
        const pending = Object.values(db.posts).filter(q => q.author === u.name && !q.paid && !q.deleted).reduce((n, q) => n + payoutOf(q) / 2, 0);
        const own = me && me.name === u.name;
        return send(res, 200, { name: u.name, honey: r3(u.honey || 0), power: r3(u.power || 0), dollars: r3(u.dollars || 0), savings: r3(u.savings || 0), pendingAuthor: r3(pending),
          powerDown: u.pd ? { left: u.pd.left, part: u.pd.part, next: u.pd.next } : null, withdraws: own ? (u.withdraws || []).filter(w => !w.done) : undefined,
          history: (own ? [...(u.history || []), ...db.transfers.filter(t => t.from === u.name || t.to === u.name).map(t => ({ at: t.at, text: t.from === u.name ? `Sent ${t.amount.toFixed(3)} ${t.asset} to @${t.to}` : `Received ${t.amount.toFixed(3)} ${t.asset} from @${t.from}`, memo: t.memo }))] : []).sort((a, b) => b.at - a.at).slice(0, 60),
          rewards: (u.rewards || []).slice(0, 40).map(r => ({ ...r, title: db.posts[r.post] ? (db.posts[r.post].title || 'a comment') : '' })), apr: SAVINGS_APR, voteValue: r3(effPower(u) * mana(u) * 0.02 * 50 * VALUE), mana: Math.round(mana(u) * 1000) / 10 });
      }
      if (M('GET', '/api/communities')) {
        const q = clean(url.searchParams.get('q'), 40).toLowerCase();
        const list = Object.values(db.communities).filter(c => !q || (c.title + ' ' + c.about).toLowerCase().includes(q)).map(c => ({ id: c.id, title: c.title, about: c.about, hue: c.hue, subs: c.subs.length, posts: Object.values(db.posts).filter(x => x.community === c.id && !x.parent && !x.deleted).length, subscribed: !!(me && c.subs.includes(me.name)) }));
        return send(res, 200, { communities: list.sort((a, b) => b.subs - a.subs || b.posts - a.posts) });
      }
      if (M('GET', /^\/api\/community\/([\w-]+)$/)) {
        const c = db.communities[p.split('/').pop()]; if (!c) return send(res, 404, { error: 'Community not found' });
        return send(res, 200, { community: { id: c.id, title: c.title, about: c.about, rules: c.rules || '', hue: c.hue, owner: c.owner, mods: c.mods, subs: c.subs.length, created: c.created, subscribed: !!(me && c.subs.includes(me.name)), mod: !!(me && c.mods.includes(me.name)),
          authors: [...new Set(Object.values(db.posts).filter(x => x.community === c.id && !x.deleted).map(x => x.author))].length } });
      }
      if (M('GET', '/api/tags')) {
        const t = {}; for (const x of Object.values(db.posts)) if (!x.parent && !x.deleted) for (const g of (x.tags || [])) { t[g] = t[g] || { tag: g, posts: 0, payout: 0 }; t[g].posts++; t[g].payout += payoutOf(x); }
        return send(res, 200, { tags: Object.values(t).sort((a, b) => b.posts - a.posts || b.payout - a.payout).slice(0, 60).map(x => ({ ...x, payout: r3(x.payout) })) });
      }
      if (M('GET', '/api/search')) {
        const q = clean(url.searchParams.get('q'), 80).toLowerCase(); if (q.length < 2) return send(res, 200, { posts: [], users: [], communities: [] });
        const words = q.split(/\s+/).filter(Boolean), hit = s => words.every(w => s.includes(w));
        return send(res, 200, {
          posts: Object.values(db.posts).filter(x => !x.deleted && !x.parent && hit(`${x.title} ${x.body} ${(x.tags || []).join(' ')}`.toLowerCase())).sort((a, b) => b.created - a.created).slice(0, 30).map(x => postPub(x, me)),
          users: Object.values(db.users).filter(u => hit(`${u.name} ${u.display || ''} ${u.about || ''}`.toLowerCase())).slice(0, 10).map(u => userPub(u, me)),
          communities: Object.values(db.communities).filter(c => hit(`${c.title} ${c.about}`.toLowerCase())).slice(0, 10).map(c => ({ id: c.id, title: c.title, hue: c.hue, subs: c.subs.length })) });
      }

      if (!me) return send(res, 401, { error: 'Please log in.' });
      if (M('GET', '/api/me')) return send(res, 200, meOut(me));
      if (M('POST', '/api/logout')) { delete db.sessions[(req.headers.authorization || '').slice(7)]; save(); return send(res, 200, { ok: true }); }
      if (M('PATCH', '/api/me')) {
        for (const [k, n] of [['display', 40], ['about', 300], ['location', 40], ['website', 120], ['avatar', 300], ['cover', 300]]) if (k in b) me[k] = clean(b[k], n);
        for (const k of ['avatar', 'cover', 'website']) if (me[k] && !/^https:\/\//.test(me[k])) me[k] = '';
        save(); return send(res, 200, meOut(me));
      }
      // ----- write
      if (M('POST', '/api/post')) {
        if (limited('post:' + me.name, b.parent ? 20 : 6, 10 * 60e3)) return send(res, 429, { error: b.parent ? 'You are commenting very fast. Take a short break.' : 'You can publish up to 6 posts every 10 minutes.' });
        const body0 = clean(b.body, 60000); if (body0.length < 2) return send(res, 400, { error: 'Write something first.' });
        if (b.parent) {
          const par = db.posts[b.parent]; if (!par || par.deleted) return send(res, 404, { error: 'That post is gone.' });
          const root = rootOf(par); if (root.community && db.communities[root.community] && (db.communities[root.community].muted || []).includes(me.name)) return send(res, 403, { error: 'You are muted in this community.' });
          const c = { id: id(7), author: me.name, permlink: 're-' + par.author + '-' + Date.now().toString(36), body: body0, parent: par.id, depth: Math.min(8, (par.depth || 0) + 1), created: Date.now(), votes: [], payout: '50' };
          db.posts[c.id] = c; if (par.author !== me.name) notify(par.author, { type: 'reply', from: me.name, post: c.id }); mentions(body0, me.name, c.id); save();
          return send(res, 200, { post: postPub(c, me, true) });
        }
        const title = clean(b.title, 255); if (title.length < 3) return send(res, 400, { error: 'Give your post a title.' });
        const tags = [...new Set((Array.isArray(b.tags) ? b.tags : String(b.tags || '').split(/[\s,]+/)).map(t => String(t).toLowerCase().replace(/^#/, '')).filter(tagOk))].slice(0, 10);
        const community = b.community && db.communities[b.community] ? b.community : null;
        if (community && (db.communities[community].muted || []).includes(me.name)) return send(res, 403, { error: 'You are muted in this community.' });
        const x = { id: id(7), author: me.name, permlink: slugify(title) + '-' + id(3).toLowerCase(), title, body: body0, tags: tags.length ? tags : ['blog'], community, created: Date.now(), votes: [], depth: 0, payout: ['50', '100', 'decline'].includes(b.payout) ? b.payout : '50' };
        db.posts[x.id] = x; mentions(body0, me.name, x.id);
        for (const u of Object.values(db.users)) if ((u.follows || []).includes(me.name) && u.name !== me.name && (u.notify || 'on') === 'on') notify(u.name, { type: 'newpost', from: me.name, post: x.id });
        save(); return send(res, 200, { post: postPub(x, me, true) });
      }
      if ((m = M('PATCH', /^\/api\/post\/([\w-]+)$/))) {
        const x = db.posts[m[1]]; if (!x || x.deleted || x.author !== me.name) return send(res, 404, { error: 'Post not found' }); if (x.paid) return send(res, 400, { error: 'Paid-out posts can no longer be edited.' });
        if ('body' in b) { const bd = clean(b.body, 60000); if (bd.length < 2) return send(res, 400, { error: 'Write something first.' }); x.body = bd; }
        if (!x.parent && 'title' in b) { const t = clean(b.title, 255); if (t.length >= 3) x.title = t; }
        if (!x.parent && 'tags' in b) { const tags = [...new Set((Array.isArray(b.tags) ? b.tags : String(b.tags).split(/[\s,]+/)).map(t => String(t).toLowerCase().replace(/^#/, '')).filter(tagOk))].slice(0, 10); if (tags.length) x.tags = tags; }
        x.edited = Date.now(); save(); return send(res, 200, { post: postPub(x, me, true) });
      }
      if ((m = M('DELETE', /^\/api\/post\/([\w-]+)$/))) {
        const x = db.posts[m[1]]; if (!x || x.deleted || x.author !== me.name) return send(res, 404, { error: 'Post not found' });
        if ((x.votes || []).some(v => v.rs > 0) || children(x.id).length) return send(res, 400, { error: 'Posts with votes or replies cannot be deleted (just like Hive). You can edit it instead.' });
        x.deleted = true; save(); return send(res, 200, { ok: true });
      }
      if ((m = M('POST', /^\/api\/post\/([\w-]+)\/vote$/))) {
        const x = db.posts[m[1]]; if (!x || x.deleted) return send(res, 404, { error: 'Post not found' }); if (x.paid) return send(res, 400, { error: 'Voting is closed: this post already paid out.' });
        const w = Math.max(-100, Math.min(100, Math.round(+b.weight || 0))) / 100;
        const old = (x.votes || []).find(v => v.voter === me.name);
        if (old && old.changes >= 4) return send(res, 400, { error: 'You can change a vote up to 4 times.' });
        if (x.author === me.name && w < 0) return send(res, 400, { error: "You can't downvote yourself." });
        x.votes = (x.votes || []).filter(v => v.voter !== me.name);
        const a = db.users[x.author];
        if (old && a) a.repRaw = (a.repRaw || 0) - (old.rs > 0 || rep(me) >= rep(a) ? old.rs : 0);
        if (w !== 0) {
          const kind = w < 0 ? 'down' : 'up', mn = mana(me, kind); if (mn < 0.01) return send(res, 400, { error: `Your ${kind === 'down' ? 'downvote ' : ''}voting power is empty. It recharges fully in 5 days.` });
          const used = mn * 0.02 * Math.abs(w); useMana(me, kind, used);
          const rs = r3(Math.sign(w) * effPower(me) * used * 50 * (Date.now() - x.created < 5 * 60e3 ? 0.75 : 1)); // early votes give part of their curation back
          x.votes.push({ voter: me.name, weight: w, rs, at: Date.now(), changes: old ? (old.changes || 0) + 1 : 0 });
          if (a && (rs > 0 || rep(me) >= rep(a))) a.repRaw = (a.repRaw || 0) + rs; // like Hive, only higher-reputation accounts can lower reputation
          if (w > 0 && x.author !== me.name) notify(x.author, { type: 'vote', from: me.name, post: x.id, pct: Math.round(w * 100) });
        }
        save(); return send(res, 200, { post: postPub(x, me), me: meOut(me) });
      }
      if ((m = M('POST', /^\/api\/post\/([\w-]+)\/reblog$/))) {
        const x = db.posts[m[1]]; if (!x || x.deleted || x.parent) return send(res, 404, { error: 'Post not found' }); if (x.author === me.name) return send(res, 400, { error: "You can't reblog your own post." });
        x.reblogs = x.reblogs || []; const i = x.reblogs.indexOf(me.name); if (i >= 0) { x.reblogs.splice(i, 1); } else { x.reblogs.push(me.name); (x.reblogAt = x.reblogAt || {})[me.name] = Date.now(); notify(x.author, { type: 'reblog', from: me.name, post: x.id }); }
        save(); return send(res, 200, { reblogged: i < 0 });
      }
      if ((m = M('POST', /^\/api\/user\/([a-z0-9-]+)\/(follow|mute)$/))) {
        const [, , , n, what] = p.split('/'); if (!db.users[n] || n === me.name) return send(res, 400, { error: "Can't do that." });
        const k = what === 'follow' ? 'follows' : 'mutes'; me[k] = me[k] || []; const i = me[k].indexOf(n); i < 0 ? me[k].push(n) : me[k].splice(i, 1);
        if (what === 'follow' && i < 0) notify(n, { type: 'follow', from: me.name }); save(); return send(res, 200, { on: i < 0 });
      }
      if (M('GET', '/api/notifications')) { const n = (me.notes || []).slice(0, 60).map(x => ({ ...x, title: x.post && db.posts[x.post] ? (db.posts[x.post].title || (rootOf(db.posts[x.post]) || {}).title || '') : '', link: x.post && db.posts[x.post] ? x.post : null })); (me.notes || []).forEach(x => x.read = true); save(); return send(res, 200, { notes: n }); }
      // ----- communities
      if (M('POST', '/api/community')) {
        const title = clean(b.title, 40); if (title.length < 3) return send(res, 400, { error: 'Community name: at least 3 characters.' });
        if (Object.values(db.communities).filter(c => c.owner === me.name).length >= 3) return send(res, 400, { error: 'You can own up to 3 communities.' });
        if (Object.values(db.communities).some(c => c.title.toLowerCase() === title.toLowerCase())) return send(res, 409, { error: 'That name is taken.' });
        const cid = 'hc-' + (100100 + (++db.seq) + Math.floor(Math.random() * 1000)); db.communities[cid] = { id: cid, title, about: clean(b.about, 300), rules: clean(b.rules, 2000), owner: me.name, mods: [me.name], subs: [me.name], muted: [], created: Date.now(), hue: Math.floor(Math.random() * 360) };
        save(); return send(res, 200, { id: cid });
      }
      if ((m = M('POST', /^\/api\/community\/([\w-]+)\/(subscribe|settings|mod|mute|pin|mutepost)$/))) {
        const c = db.communities[m[1]], act = m[2]; if (!c) return send(res, 404, { error: 'Community not found' });
        if (act === 'subscribe') { const i = c.subs.indexOf(me.name); i < 0 ? c.subs.push(me.name) : c.subs.splice(i, 1); save(); return send(res, 200, { subscribed: i < 0 }); }
        if (!c.mods.includes(me.name)) return send(res, 403, { error: 'Only moderators can do that.' });
        if (act === 'settings') { if ('about' in b) c.about = clean(b.about, 300); if ('rules' in b) c.rules = clean(b.rules, 2000); save(); return send(res, 200, { ok: true }); }
        if (act === 'mod') { if (c.owner !== me.name) return send(res, 403, { error: 'Only the owner can change moderators.' }); const n = clean(b.user, 16).toLowerCase(); if (!db.users[n]) return send(res, 404, { error: 'No such account.' }); const i = c.mods.indexOf(n); if (n === c.owner) return send(res, 400, { error: 'The owner is always a moderator.' }); i < 0 ? c.mods.push(n) : c.mods.splice(i, 1); save(); return send(res, 200, { mods: c.mods }); }
        if (act === 'mute') { const n = clean(b.user, 16).toLowerCase(); if (!db.users[n] || c.mods.includes(n)) return send(res, 400, { error: "Can't mute that account." }); c.muted = c.muted || []; const i = c.muted.indexOf(n); i < 0 ? c.muted.push(n) : c.muted.splice(i, 1); save(); return send(res, 200, { muted: i < 0 }); }
        const x = db.posts[b.post]; if (!x || x.community !== c.id) return send(res, 404, { error: 'Post not found in this community.' });
        if (act === 'pin') { x.pinned = !x.pinned; save(); return send(res, 200, { pinned: x.pinned }); }
        if (act === 'mutepost') { x.muted = !x.muted; save(); return send(res, 200, { muted: x.muted }); }
      }
      // ----- wallet
      const amt = v => Math.round(+v * 1000) / 1000;
      if (M('POST', '/api/wallet/transfer')) {
        const to = clean(b.to, 16).toLowerCase().replace(/^@/, ''), a = amt(b.amount), asset = b.asset === 'HD' ? 'HD' : 'HONEY', k = asset === 'HD' ? 'dollars' : 'honey';
        if (!db.users[to] || to === me.name) return send(res, 400, { error: 'Check the account name.' }); if (!(a >= 0.001)) return send(res, 400, { error: 'Enter an amount.' }); if ((me[k] || 0) < a) return send(res, 400, { error: `You only have ${(me[k] || 0).toFixed(3)} ${asset}.` });
        if (limited('tx:' + me.name, 20, 60e3)) return send(res, 429, { error: 'Slow down.' });
        me[k] = r3(me[k] - a); db.users[to][k] = r3((db.users[to][k] || 0) + a); const t = { at: Date.now(), from: me.name, to, amount: a, asset, memo: clean(b.memo, 200) }; db.transfers.push(t); notify(to, { type: 'transfer', from: me.name, amount: a, asset });
        save(); return send(res, 200, { ok: true });
      }
      if (M('POST', '/api/wallet/powerup')) { const a = amt(b.amount); if (!(a >= 0.001) || (me.honey || 0) < a) return send(res, 400, { error: 'Not enough HONEY.' }); me.honey = r3(me.honey - a); me.power = r3((me.power || 0) + a); (me.history = me.history || []).unshift({ at: Date.now(), text: `Powered up ${a.toFixed(3)} HONEY` }); save(); return send(res, 200, { ok: true }); }
      if (M('POST', '/api/wallet/powerdown')) {
        const a = amt(b.amount); if (a === 0) { me.pd = null; save(); return send(res, 200, { ok: true, stopped: true }); }
        if (!(a >= 0.001) || a > (me.power || 0)) return send(res, 400, { error: 'You don\'t have that much Honey Power.' });
        me.pd = { total: a, left: a, part: r3(a / POWER_DOWN_WEEKS), next: Date.now() + WEEK }; (me.history = me.history || []).unshift({ at: Date.now(), text: `Started power down of ${a.toFixed(3)} HP over ${POWER_DOWN_WEEKS} weeks` }); save(); return send(res, 200, { ok: true });
      }
      if (M('POST', '/api/wallet/savings')) {
        const a = amt(b.amount); interest(me);
        if (b.action === 'deposit') { if (!(a >= 0.001) || (me.dollars || 0) < a) return send(res, 400, { error: 'Not enough Honey Dollars.' }); me.dollars = r3(me.dollars - a); me.savings = r3((me.savings || 0) + a); me.savingsAt = Date.now(); }
        else { if (!(a >= 0.001) || (me.savings || 0) < a) return send(res, 400, { error: 'Not that much in savings.' }); me.savings = r3(me.savings - a); (me.withdraws = me.withdraws || []).push({ amount: a, at: Date.now() + SAVINGS_WAIT }); }
        (me.history = me.history || []).unshift({ at: Date.now(), text: b.action === 'deposit' ? `Moved ${a.toFixed(3)} HD to savings` : `Started withdrawing ${a.toFixed(3)} HD from savings (3 days)` }); save(); return send(res, 200, { ok: true });
      }
      if (M('POST', '/api/wallet/convert')) { // Honey Dollars -> HONEY at 1:1 (demo price)
        const a = amt(b.amount); if (!(a >= 0.001) || (me.dollars || 0) < a) return send(res, 400, { error: 'Not enough Honey Dollars.' }); me.dollars = r3(me.dollars - a); me.honey = r3((me.honey || 0) + a); (me.history = me.history || []).unshift({ at: Date.now(), text: `Converted ${a.toFixed(3)} HD to HONEY` }); save(); return send(res, 200, { ok: true });
      }
      return send(res, 404, { error: 'Not found' });
    }
    // RSS feed for a blog: /@name/rss
    if ((/^\/@[a-z0-9-]+\/rss$/).test(p)) {
      const n = p.split('/')[1].slice(1), u = db.users[n]; if (!u) { res.writeHead(404); return res.end(); }
      const base = `https://${req.headers['x-forwarded-host'] || req.headers.host}`, e = s => String(s || '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
      const items = Object.values(db.posts).filter(q => q.author === n && !q.parent && !q.deleted).sort((a, b) => b.created - a.created).slice(0, 20).map(q => `<item><title>${e(q.title)}</title><link>${base}/@${n}/${q.permlink}</link><guid>${base}/@${n}/${q.permlink}</guid><pubDate>${new Date(q.created).toUTCString()}</pubDate><description>${e(excerpt(q.body, 400))}</description></item>`).join('');
      res.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=utf-8' }); return res.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>@${n} on Honeycomb</title><link>${base}/@${n}</link><description>${e(u.about)}</description>${items}</channel></rss>`);
    }
    let f = path.normalize(path.join(PUB, p));
    if (!f.startsWith(PUB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(PUB, 'index.html');
    const ext = path.extname(f); let buf = fs.readFileSync(f);
    const pm = p.match(/^\/@([a-z0-9-]+)\/([\w-]+)$/), op = pm && Object.values(db.posts).find(q => q.author === pm[1] && q.permlink === pm[2] && !q.deleted);
    if (op && ext === '.html') { // link previews
      const e = s => String(s || '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c])), img = firstImage(op.body);
      buf = Buffer.from(buf.toString().replace('</head>', `<meta property="og:title" content="${e(op.title || 'A comment')}"><meta property="og:description" content="${e(excerpt(op.body, 200))}">${img ? `<meta property="og:image" content="${e(img)}"><meta name="twitter:card" content="summary_large_image">` : ''}</head>`).replace(/<title>[^<]*<\/title>/, `<title>${e(op.title || 'Comment')} — Honeycomb</title>`));
    }
    const head = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600' };
    if (/\.(js|css|html|svg|json)$/.test(ext) && /gzip/.test(req.headers['accept-encoding'] || '')) { res.writeHead(200, { ...head, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' }); return res.end(zlib.gzipSync(buf)); }
    res.writeHead(200, head); res.end(buf);
  } catch (e) { console.error(e); if (!res.headersSent) send(res, 500, { error: 'Server error' }); }
});
server.listen(PORT, () => console.log('Honeycomb on :' + PORT));
