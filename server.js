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
fs.mkdirSync(DATA_DIR, { recursive: true }); const IMG_DIR = path.join(DATA_DIR, 'img'); fs.mkdirSync(IMG_DIR, { recursive: true });
const DB_FILE = path.join(DATA_DIR, 'db.json');
let db = { users: {}, sessions: {}, posts: {}, communities: {}, transfers: [], seq: 0, witnesses: {}, proposals: {}, fund: 5000 };
try { db = { ...db, ...JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) }; } catch (_) {}
let saveT; const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { fs.writeFileSync(DB_FILE + '.tmp', JSON.stringify(db)); fs.renameSync(DB_FILE + '.tmp', DB_FILE); }, 150); };

// write pending changes before a redeploy or restart stops the server
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { try { clearTimeout(saveT); fs.writeFileSync(DB_FILE, JSON.stringify(db)); } catch (_) {} process.exit(0); });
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
const delegatedOut = u => Object.values(db.users).reduce((n, x) => n + ((x.delIn || {})[u.name] || 0), 0);
const delegatedIn = u => Object.values(u.delIn || {}).reduce((n, v) => n + v, 0);
const effPower = u => Math.max(0, (u.power || 0) - (u.pd ? u.pd.left : 0) - delegatedOut(u) - (u.delReturning || []).reduce((n, d) => n + d.amount, 0) + delegatedIn(u)); // Honey Power that votes
// Resource Credits: every action uses some, they recharge over 5 days; more Honey Power = more RC
const rcMax = u => 200 + effPower(u) * 4;
function rc(u) { const m = u.rc || { v: rcMax(u), t: Date.now() }; return Math.min(rcMax(u), m.v + (Date.now() - m.t) / MANA_REGEN * rcMax(u)); }
const RC_COST = { post: 25, comment: 6, vote: 1, transfer: 3, other: 3 };
const hasRc = (u, kind) => rc(u) >= (RC_COST[kind] || 3);
function useRc(u, kind) { const c = RC_COST[kind] || 5, have = rc(u); if (have < c) return false; u.rc = { v: have - c, t: Date.now() }; return true; }
const rcPct = u => Math.round(rc(u) / rcMax(u) * 1000) / 10;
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
    pinned: !!p.pinned, muted: !!p.muted, wave: !!p.wave, poll: p.poll ? { q: p.poll.q, options: p.poll.options, ends: p.poll.ends, counts: p.poll.options.map((_, i) => Object.values(p.poll.votes || {}).filter(v => v === i).length), mine: me && p.poll.votes ? p.poll.votes[me.name] ?? null : null } : null, revisions: (p.revs || []).length, bookmarked: !!(me && (me.bookmarks || []).includes(p.id)), words: String(p.body || '').split(/\s+/).filter(Boolean).length, promoted: r3(p.promoted || 0), beneficiaries: p.bens || [], deleted: !!p.deleted, depth: p.depth || 0,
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
    let authorPart = total / 2; const curPart = total - authorPart, a = db.users[p.author];
    const paid = { total: r3(total), author: r3(authorPart), curators: r3(curPart), at: now };
    let authorLeft = authorPart;
    for (const bn of (p.bens || [])) { const u = db.users[bn.account]; if (!u || authorPart <= 0) continue; const amt = authorPart * bn.pct / 100; authorLeft -= amt; u.power = r3((u.power || 0) + amt / 2); u.dollars = r3((u.dollars || 0) + amt / 2); (u.rewards = u.rewards || []).unshift({ at: now, kind: 'beneficiary', post: p.id, amount: r3(amt) }); }
    authorPart = authorLeft;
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
  // returning delegations come back after 5 days
  for (const u of Object.values(db.users)) if (u.delReturning && u.delReturning.length) { const before = u.delReturning.length; u.delReturning = u.delReturning.filter(d => d.at > now); if (u.delReturning.length !== before) changed = true; }
  // proposals: once a day, fund the ones voted above the "return proposal" line
  const dayNo = Math.floor(now / DAY); if (db.propDay !== dayNo) { db.propDay = dayNo; db.fund = r3((db.fund || 0) + 1000);
    const ranked = Object.values(db.proposals).map(pr => ({ pr, votes: propVotes(pr) })).filter(x => now >= x.pr.start && now < x.pr.end).sort((a, b) => b.votes - a.votes);
    const bar = Math.max(...ranked.filter(x => x.pr.isReturn).map(x => x.votes), 0);
    for (const { pr, votes } of ranked) { if (pr.isReturn || votes <= bar || db.fund < pr.daily) continue; const u = db.users[pr.receiver]; if (!u) continue; db.fund = r3(db.fund - pr.daily); u.dollars = r3((u.dollars || 0) + pr.daily); pr.paid = r3((pr.paid || 0) + pr.daily); (u.history = u.history || []).unshift({ at: now, text: `Proposal "${pr.title}" paid ${pr.daily.toFixed(3)} HD` }); }
    changed = true; }
  // savings withdrawals finish after 3 days
  for (const u of Object.values(db.users)) for (const w of (u.withdraws || [])) if (!w.done && now >= w.at) { w.done = true; u.dollars = r3((u.dollars || 0) + w.amount); changed = true; (u.history = u.history || []).unshift({ at: now, text: `Savings withdrawal of ${w.amount.toFixed(3)} HD arrived` }); }
  if (changed) save();
}
setInterval(payouts, 60e3);
function publishScheduled() { // scheduled drafts go live when their time comes
  for (const d of Object.values(db.drafts || {})) if (d.at && d.at <= Date.now()) {
    const u = db.users[d.owner]; if (!u) { delete db.drafts[d.id]; continue; }
    const r = createPost(u, d);
    if (r.error) { d.at = undefined; d.error = r.error; notify(u.name, { type: 'schedule', text: 'Your scheduled post could not be published: ' + r.error }); }
    else { delete db.drafts[d.id]; notify(u.name, { type: 'schedule', post: r.post.id, text: 'Your scheduled post is live.' }); }
    save();
  }
}
setInterval(() => { try { publishScheduled(); } catch (e) { console.error(e); } }, 20e3);
const propVotes = pr => Object.values(db.users).filter(u => (u.propVotes || []).includes(pr.id)).reduce((n, u) => n + (u.power || 0), 0);
const witnessVotes = w => Object.values(db.users).filter(u => (u.witVotes || []).includes(w)).reduce((n, u) => n + (u.power || 0), 0);
if (!Object.values(db.proposals).some(p => p.isReturn)) { db.proposals['p0'] = { id: 'p0', title: 'Return proposal (votes for this one set the funding line)', receiver: 'treasury', daily: 0, start: 0, end: 9e15, creator: 'system', isReturn: true, created: Date.now() }; }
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
  for (const [w, url] of [['demo-bee', 'Demo witness: runs a node for the community'], ['demo-maker', 'Demo witness: backup node in Europe']]) db.witnesses[w] = { name: w, url, created: Date.now(), demo: true, missed: 0 };
  const post = (author, title, body, tags, community, daysAgo) => { const p = { id: id(7), author, permlink: slugify(title) + '-' + id(3).toLowerCase(), title, body, tags, community, created: Date.now() - daysAgo * DAY, votes: [], depth: 0, payout: '50', demo: true }; db.posts[p.id] = p; return p; };
  const a = post('demo-bee', 'Sunrise over the hills (demo post)', 'This is a **demo post** so the site is not empty.\n\nMorning light makes everything look gold. A few tips:\n\n- Get there 30 minutes before sunrise\n- Use a tripod\n- Shoot towards the light *and* away from it\n\n> The best camera is the one you have with you.', ['photography', 'travel', 'demo'], 'hc-100001', 1);
  post('demo-chef', 'Five-minute garlic noodles (demo post)', 'A **demo post**.\n\n## Ingredients\n\n1. Noodles\n2. 4 cloves garlic\n3. Soy sauce, butter, chilli\n\n## Steps\n\nBoil noodles. Fry garlic in butter until golden, add soy and chilli, toss. Done!', ['food', 'recipe', 'demo'], 'hc-100002', 2);
  post('demo-maker', 'My first wooden stool (demo post)', 'A **demo post**.\n\nThree legs are easier than four: it never wobbles. I used pine, glue and dowels.\n\n```\ncut list: 3 legs x 45 cm, seat 30 cm round\n```', ['diy', 'woodworking', 'demo'], null, 3);
  for (const [v, w] of [['demo-maker', 1], ['demo-chef', .5]]) a.votes.push({ voter: v, weight: w, rs: r3(db.users[v].power * w * 0.02 * 50 * 0.2), at: Date.now() - DAY / 2 });
  save();
}

db.witnesses = db.witnesses || {}; db.proposals = db.proposals || {}; db.drafts = db.drafts || {};
if (process.env.SEED_DEMO && !Object.keys(db.witnesses).length) { for (const [w, url] of [['demo-bee', 'Demo witness: runs a node for the community'], ['demo-maker', 'Demo witness: backup node in Europe']]) if (db.users[w]) db.witnesses[w] = { name: w, url, created: Date.now(), demo: true, missed: 0 }; save(); }
// ---------- http ----------
// ---------- Hive members: invite-only, with referral rewards ----------
// Login proves ownership of a Hive account: the browser's Hive Keychain signs a one-time message and we check that
// signature against the account's public keys on the Hive blockchain. No private key ever reaches us.
const HIVE_API = (process.env.HIVE_API || 'https://api.hive.blog,https://api.deathwing.me,https://api.openhive.network').split(',');
const FOUNDERS = (process.env.HIVE_FOUNDERS || 'honeycomb-app').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
const REF_PCT = Math.max(0, Math.min(30, +(process.env.HIVE_REFERRAL_PCT || 10)));
db.hive = db.hive || { members: {}, codes: {}, sessions: {} };
async function hiveRpc(method, params) {
  let last; for (const u of HIVE_API) { try { const r = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(10000) }); const j = await r.json(); if (j.error) throw new Error(j.error.message); return j.result; } catch (e) { last = e; } }
  throw last || new Error('Hive is not answering');
}
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58decode(str) { let n = 0n; for (const ch of str) { const i = B58.indexOf(ch); if (i < 0) throw new Error('bad base58'); n = n * 58n + BigInt(i); } let hex = n.toString(16); if (hex.length % 2) hex = '0' + hex; const lead = str.match(/^1*/)[0].length; return Buffer.concat([Buffer.alloc(lead), Buffer.from(hex, 'hex')]); }
function hivePubKey(str) { // "STM..." -> a Node public key object
  const raw = b58decode(String(str).replace(/^[A-Z]{3}/, '')), key = raw.slice(0, 33), chk = raw.slice(33, 37);
  if (key.length !== 33 || !crypto.createHash('ripemd160').update(key).digest().slice(0, 4).equals(chk)) throw new Error('bad key');
  return crypto.createPublicKey({ key: Buffer.concat([Buffer.from('3036301006072a8648ce3d020106052b8104000a032200', 'hex'), key]), format: 'der', type: 'spki' });
}
function hiveSigOk(message, sigHex, pubs) {
  const sig = Buffer.from(String(sigHex), 'hex'); if (sig.length !== 65) return false; const rs = sig.slice(1);
  return pubs.some(k => { try { return crypto.verify('sha256', Buffer.from(message), { key: hivePubKey(k), dsaEncoding: 'ieee-p1363' }, rs); } catch (_) { return false; } });
}
const nonces = new Map();
function notifyHive(to, who) { const n = (db.hive.notes = db.hive.notes || {}); (n[to] = n[to] || []).unshift({ who, at: Date.now() }); n[to] = n[to].slice(0, 50); }
const hiveUserOf = req => { const t = String(req.headers['x-hive-token'] || ''); const u = t && db.hive.sessions[t]; return u && db.hive.members[u] ? u : null; };
const isMember = u => !!db.hive.members[u] || FOUNDERS.includes(u);
const hiveMe = u => { const m = db.hive.members[u] || {}; return { user: u, inviter: m.inviter || null, refPct: REF_PCT, founder: FOUNDERS.includes(u) }; };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.xml': 'application/xml' };
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const userOf = req => { const t = (req.headers.authorization || '').replace(/^Bearer /, ''); const n = db.sessions[t]; return n && db.users[n] ? db.users[n] : null; };
async function body(req) { const ch = []; let n = 0; for await (const c of req) { n += c.length; if (n > 3e5) throw new Error('too big'); ch.push(c); } try { return JSON.parse(Buffer.concat(ch).toString() || '{}'); } catch { return {}; } }
const rate = new Map(); const limited = (key, max, ms) => { const a = (rate.get(key) || []).filter(t => Date.now() - t < ms); if (a.length >= max) return true; a.push(Date.now()); rate.set(key, a); return false; };
const meOut = u => ({ name: u.name, display: u.display || u.name, hue: u.hue, avatar: u.avatar || '', rep: Math.floor(rep(u)), mana: Math.round(mana(u) * 1000) / 10, dmana: Math.round(mana(u, 'down') * 1000) / 10,
  power: r3(u.power || 0), honey: r3(u.honey || 0), dollars: r3(u.dollars || 0), unread: (u.notes || []).filter(n => !n.read).length, subs: Object.values(db.communities).filter(c => c.subs.includes(u.name)).map(c => ({ id: c.id, title: c.title, hue: c.hue })),
  voteValue: r3(effPower(u) * mana(u) * 0.02 * 50 * VALUE), rc: rcPct(u) });
function createPost(me, b) { // used by the editor, waves and scheduled drafts
  if (!hasRc(me, b.parent || b.wave ? 'comment' : 'post')) return { code: 400, error: `Not enough Resource Credits (${rcPct(me)}%). They recharge over 5 days; more Honey Power gives more.` };
  const body0 = clean(b.body, 60000); if (body0.length < 2) return { code: 400, error: 'Write something first.' };
  if (b.parent) {
    const par = db.posts[b.parent]; if (!par || par.deleted) return { code: 404, error: 'That post is gone.' };
    const root = rootOf(par); if (root.community && db.communities[root.community] && (db.communities[root.community].muted || []).includes(me.name)) return { code: 403, error: 'You are muted in this community.' };
    const c = { id: id(7), author: me.name, permlink: 're-' + par.author + '-' + Date.now().toString(36), body: body0, parent: par.id, depth: Math.min(8, (par.depth || 0) + 1), created: Date.now(), votes: [], payout: '50' };
    db.posts[c.id] = c; useRc(me, 'comment'); if (par.author !== me.name) notify(par.author, { type: 'reply', from: me.name, post: c.id }); mentions(body0, me.name, c.id); save();
    return { post: c };
  }
  if (b.wave) { if (body0.length > 500) return { code: 400, error: 'Waves are short: 500 characters at most.' };
    const tagsW = [...new Set(String(body0).match(/#[a-z0-9-]{2,24}/gi) || [])].map(t => t.slice(1).toLowerCase()).filter(tagOk).slice(0, 5);
    const w = { id: id(7), author: me.name, bens: [], permlink: 'wave-' + Date.now().toString(36) + id(2).toLowerCase(), title: excerpt(body0, 70) || 'Wave', body: body0, tags: ['waves', ...tagsW.filter(t => t !== 'waves')], community: null, created: Date.now(), votes: [], depth: 0, payout: '50', wave: true };
    db.posts[w.id] = w; useRc(me, 'comment'); mentions(body0, me.name, w.id); save(); return { post: w }; }
  const title = clean(b.title, 255); if (title.length < 3) return { code: 400, error: 'Give your post a title.' };
  const tags = [...new Set((Array.isArray(b.tags) ? b.tags : String(b.tags || '').split(/[\s,]+/)).map(t => String(t).toLowerCase().replace(/^#/, '')).filter(tagOk))].slice(0, 10);
  const community = b.community && db.communities[b.community] ? b.community : null;
  if (community && (db.communities[community].muted || []).includes(me.name)) return { code: 403, error: 'You are muted in this community.' };
  const bens = (Array.isArray(b.beneficiaries) ? b.beneficiaries : []).map(x => ({ account: clean(x.account, 16).toLowerCase().replace(/^@/, ''), pct: Math.round(+x.pct || 0) })).filter(x => db.users[x.account] && x.account !== me.name && x.pct >= 1).slice(0, 8);
  if (bens.reduce((n, x) => n + x.pct, 0) > 100) return { code: 400, error: 'Beneficiaries can share at most 100% of the author reward.' };
  const x = { id: id(7), author: me.name, bens, permlink: slugify(title) + '-' + id(3).toLowerCase(), title, body: body0, tags: tags.length ? tags : ['blog'], community, created: Date.now(), votes: [], depth: 0, payout: ['50', '100', 'decline'].includes(b.payout) ? b.payout : '50' };
  if (b.poll && b.poll.q) { const opts = (Array.isArray(b.poll.options) ? b.poll.options : []).map(o => clean(o, 80)).filter(Boolean).slice(0, 6);
    if (opts.length < 2) return { code: 400, error: 'A poll needs at least 2 options.' };
    x.poll = { q: clean(b.poll.q, 200), options: opts, ends: Date.now() + Math.max(1, Math.min(14, +b.poll.days || 3)) * DAY, votes: {} }; }
  db.posts[x.id] = x; useRc(me, 'post'); mentions(body0, me.name, x.id);
  for (const u of Object.values(db.users)) if ((u.follows || []).includes(me.name) && u.name !== me.name && (u.notify || 'on') === 'on') notify(u.name, { type: 'newpost', from: me.name, post: x.id });
  save(); return { post: x };
}
function feedList(kind, opts, me) {
  let list = Object.values(db.posts).filter(p => !p.parent && !p.deleted && (kind === 'waves' ? p.wave : !p.wave));
  if (opts.tag) list = list.filter(p => (p.tags || []).includes(opts.tag));
  if (opts.community) list = list.filter(p => p.community === opts.community && (!p.muted || (me && (db.communities[p.community].mods || []).includes(me.name))));
  else list = list.filter(p => !p.muted);
  if (me && !opts.author) list = list.filter(p => !(me.mutes || []).includes(p.author));
  if (kind === 'feed' && me) { const f = me.follows || []; list = Object.values(db.posts).filter(p => !p.parent && !p.deleted && (f.includes(p.author) || (p.reblogs || []).some(r => f.includes(r)))); }
  if (kind === 'trending') list.sort((a, b) => score(b, 'trending') - score(a, 'trending'));
  else if (kind === 'hot') list.sort((a, b) => score(b, 'hot') - score(a, 'hot'));
  else if (kind === 'payout') list = list.filter(p => !p.paid).sort((a, b) => payoutOf(b) - payoutOf(a));
  else if (kind === 'promoted') list = list.filter(p => (p.promoted || 0) > 0).sort((a, b) => b.promoted - a.promoted);
  else list.sort((a, b) => b.created - a.created);
  if (opts.community && kind !== 'payout') list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
  return list;
}

const ASSET_V = Date.now().toString(36);
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), p = url.pathname;
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  try {
    if (p.startsWith('/api/')) {
      payouts();
      const me = userOf(req), b = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && p !== '/api/image' && p !== '/api/image-hive' ? await body(req) : {};
      const M = (method, re) => req.method === method && (typeof re === 'string' ? p === re : p.match(re)); let m;
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0];
      if (M('GET', '/api/info')) return send(res, 200, { payoutDays: PAYOUT_MS / DAY, value: VALUE, startPower: START_POWER, savingsApr: SAVINGS_APR, powerDownWeeks: POWER_DOWN_WEEKS, hiveBeneficiary: (process.env.HIVE_BENEFICIARY || '').toLowerCase().replace(/^@/, '') || null, hiveBeneficiaryPct: Math.max(0, Math.min(10, +process.env.HIVE_BENEFICIARY_PCT || 0)), hiveReferralPct: REF_PCT, hiveInviteOnly: true });
      // ----- Hive members (invite-only) -----
      if (M('POST', '/api/hive/challenge')) { if (limited('hc:' + ip, 30, 6e5)) return send(res, 429, { error: 'Too many tries. Wait a few minutes.' });
        const n = id(12); nonces.set(n, Date.now()); for (const [k, t] of nonces) if (Date.now() - t > 6e5) nonces.delete(k); return send(res, 200, { nonce: n }); }
      if ((m = M('GET', /^\/api\/hive\/invite\/([\w-]{6,40})$/))) { const c = db.hive.codes[m[1]]; return send(res, 200, c && !c.usedBy ? { valid: true, inviter: c.by } : { valid: false }); }
      if (M('POST', '/api/hive/login')) {
        const u = clean(b.user, 16).toLowerCase().replace(/^@/, ''), n = clean(b.nonce, 40), code = clean(b.invite, 40);
        if (!/^[a-z][a-z0-9.-]{2,15}$/.test(u) || !nonces.has(n)) return send(res, 400, { error: 'Login expired. Try again.' }); nonces.delete(n);
        const c = code ? db.hive.codes[code] : null;
        if (!isMember(u) && !(c && !c.usedBy)) return send(res, 403, { error: code ? 'This invite link was already used or is not valid. Ask for a new one.' : 'Honeycomb is invite-only. Ask a member for an invite link.', needInvite: true });
        let acc; try { acc = (await hiveRpc('condenser_api.get_accounts', [[u]]))[0]; } catch (e) { return send(res, 502, { error: 'Could not reach Hive. Try again.' }); }
        if (!acc) return send(res, 404, { error: 'No Hive account called @' + u });
        const pubs = [...acc.posting.key_auths, ...acc.active.key_auths].map(k => k[0]);
        if (!hiveSigOk(`Log in to Honeycomb as @${u} (${n})`, b.sig, pubs)) return send(res, 401, { error: 'The signature did not match this account.' });
        if (!db.hive.members[u]) { if (c && !c.usedBy && c.by !== u) { c.usedBy = u; c.usedAt = Date.now(); db.hive.members[u] = { inviter: c.by, joined: Date.now(), code }; notifyHive(c.by, u); } else db.hive.members[u] = { inviter: null, joined: Date.now() }; }
        const t = id(24); db.hive.sessions[t] = u; save(); return send(res, 200, { token: t, ...hiveMe(u) });
      }
      if (p.startsWith('/api/hive/')) {
        const hu = hiveUserOf(req); if (!hu) return send(res, 401, { error: 'Log in with Hive first.' });
        if (M('GET', '/api/hive/me')) return send(res, 200, hiveMe(hu));
        if (M('POST', '/api/hive/logout')) { for (const [k, v] of Object.entries(db.hive.sessions)) if (v === hu && k === req.headers['x-hive-token']) delete db.hive.sessions[k]; save(); return send(res, 200, { ok: true }); }
        if (M('GET', '/api/hive/invites')) {
          const codes = Object.entries(db.hive.codes).filter(([, c]) => c.by === hu && !c.usedBy).map(([code, c]) => ({ code, at: c.at }));
          const invited = Object.entries(db.hive.members).filter(([, x]) => x.inviter === hu).map(([user, x]) => ({ user, joined: x.joined })).sort((a, b) => b.joined - a.joined);
          return send(res, 200, { codes, invited, refPct: REF_PCT, notes: (db.hive.notes || {})[hu] || [] });
        }
        if (M('POST', '/api/hive/invites')) {
          if (Object.values(db.hive.codes).filter(c => c.by === hu && !c.usedBy).length >= 10) return send(res, 400, { error: 'You have 10 unused invites. Share those first.' });
          if (limited('inv:' + hu, 30, 864e5)) return send(res, 429, { error: 'That is a lot of invites for one day. Try tomorrow.' });
          const code = id(9); db.hive.codes[code] = { by: hu, at: Date.now() }; save(); return send(res, 200, { code });
        }
        if ((m = M('DELETE', /^\/api\/hive\/invites\/([\w-]{6,40})$/))) { const c = db.hive.codes[m[1]]; if (!c || c.by !== hu || c.usedBy) return send(res, 404, { error: 'Invite not found' }); delete db.hive.codes[m[1]]; save(); return send(res, 200, { ok: true }); }
        return send(res, 404, { error: 'Not found' });
      }
      // ----- accounts
      if (M('POST', '/api/register') || M('POST', '/api/login')) {
        if (limited('auth:' + ip, 25, 6e5)) return send(res, 429, { error: 'Too many tries. Wait a few minutes.' });
        const name = clean(b.name, 16).toLowerCase(), pw = String(b.password || '');
        if (!/^[a-z][a-z0-9-]{2,15}$/.test(name)) return send(res, 400, { error: 'Account name: 3–16 lowercase letters, numbers or dashes, starting with a letter.' });
        if (pw.length < 8) return send(res, 400, { error: 'Password: at least 8 characters.' });
        if (p === '/api/register' && process.env.SANDBOX_OPEN !== '1' && !hiveUserOf(req)) return send(res, 403, { error: 'The sandbox is for Honeycomb members. Join with an invite link and log in with Hive first.', needInvite: true });
        if (p === '/api/register') { if (db.users[name]) return send(res, 409, { error: 'That account name is taken.' }); db.users[name] = { name, display: clean(b.display, 40) || name, pw: hash(pw), created: Date.now(), hue: Math.floor(Math.random() * 360), power: START_POWER, honey: 0, dollars: 0 };
          (db.users[name].history = []).unshift({ at: Date.now(), text: `Welcome! You got ${START_POWER} Honey Power to start voting.` }); }
        else if (!db.users[name] || db.users[name].demo || !checkPw(pw, db.users[name].pw)) return send(res, 401, { error: 'Wrong account name or password.' });
        const tok = id(24); db.sessions[tok] = name; save(); return send(res, 200, { token: tok, me: meOut(db.users[name]) });
      }
      // ----- public reads
      if (M('GET', /^\/api\/feed\/(trending|hot|created|payout|feed|promoted|waves)$/)) {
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
          delegationsOut: Object.values(db.users).filter(x => (x.delIn || {})[u.name]).map(x => ({ to: x.name, amount: x.delIn[u.name] })), delegationsIn: Object.entries(u.delIn || {}).map(([from, amount]) => ({ from, amount })), returning: (u.delReturning || []).map(d => ({ amount: d.amount, at: d.at })), effective: r3(effPower(u)), rc: rcPct(u), rewards: (u.rewards || []).slice(0, 40).map(r => ({ ...r, title: db.posts[r.post] ? (db.posts[r.post].title || 'a comment') : '' })), apr: SAVINGS_APR, voteValue: r3(effPower(u) * mana(u) * 0.02 * 50 * VALUE), mana: Math.round(mana(u) * 1000) / 10 });
      }
      if (M('GET', '/api/witnesses')) {
        const list = Object.values(db.witnesses).map(w => ({ name: w.name, url: w.url, demo: !!w.demo, votes: r3(witnessVotes(w.name)), voters: Object.values(db.users).filter(u => (u.witVotes || []).includes(w.name)).length, voted: !!(me && (me.witVotes || []).includes(w.name)), created: w.created })).sort((a, b) => b.votes - a.votes);
        return send(res, 200, { witnesses: list.map((w, i) => ({ ...w, rank: i + 1, active: i < 21 })), myVotes: me ? (me.witVotes || []).length : 0 });
      }
      if (M('GET', '/api/proposals')) {
        const now = Date.now(), list = Object.values(db.proposals).map(pr => ({ ...pr, votes: r3(propVotes(pr)), voted: !!(me && (me.propVotes || []).includes(pr.id)), status: pr.isReturn ? 'return' : now < pr.start ? 'upcoming' : now >= pr.end ? 'expired' : 'active' })).sort((a, b) => b.votes - a.votes);
        const bar = Math.max(...list.filter(p => p.isReturn).map(p => p.votes), 0);
        return send(res, 200, { fund: r3(db.fund || 0), proposals: list.map(p => ({ ...p, funded: !p.isReturn && p.status === 'active' && p.votes > bar })) });
      }
      if (M('GET', /^\/api\/user\/([a-z0-9-]+)\/communities$/)) { const n = p.split('/')[3]; return send(res, 200, { communities: Object.values(db.communities).filter(c => c.subs.includes(n)).map(c => ({ id: c.id, title: c.title, about: c.about, hue: c.hue, subs: c.subs.length, role: c.owner === n ? 'owner' : c.mods.includes(n) ? 'mod' : 'member' })) }); }
      if (M('GET', '/api/communities')) {
        const q = clean(url.searchParams.get('q'), 40).toLowerCase();
        const list = Object.values(db.communities).filter(c => !q || (c.title + ' ' + c.about).toLowerCase().includes(q)).map(c => ({ id: c.id, title: c.title, about: c.about, hue: c.hue, subs: c.subs.length, posts: Object.values(db.posts).filter(x => x.community === c.id && !x.parent && !x.deleted).length, subscribed: !!(me && c.subs.includes(me.name)) }));
        return send(res, 200, { communities: list.sort((a, b) => b.subs - a.subs || b.posts - a.posts) });
      }
      if (M('GET', /^\/api\/community\/([\w-]+)$/)) {
        const c = db.communities[p.split('/').pop()]; if (!c) return send(res, 404, { error: 'Community not found' });
        return send(res, 200, { community: { id: c.id, title: c.title, about: c.about, rules: c.rules || '', hue: c.hue, owner: c.owner, mods: c.mods, subs: c.subs.length, created: c.created, subscribed: !!(me && c.subs.includes(me.name)), mod: !!(me && c.mods.includes(me.name)),
          authors: [...new Set(Object.values(db.posts).filter(x => x.community === c.id && !x.deleted).map(x => x.author))].length, pending: r3(Object.values(db.posts).filter(x => !x.paid && !x.deleted && (x.community === c.id || (rootOf(x) || {}).community === c.id)).reduce((n, x) => n + payoutOf(x), 0)), muted: c.mods.includes(me && me.name) ? (c.muted || []) : undefined } });
      }
      if (M('GET', '/api/tags')) {
        const t = {}; for (const x of Object.values(db.posts)) if (!x.parent && !x.deleted) for (const g of (x.tags || [])) { t[g] = t[g] || { tag: g, posts: 0, payout: 0 }; t[g].posts++; t[g].payout += payoutOf(x); }
        return send(res, 200, { tags: Object.values(t).sort((a, b) => b.posts - a.posts || b.payout - a.payout).slice(0, 60).map(x => ({ ...x, payout: r3(x.payout) })) });
      }
      if (M('GET', '/api/users/suggest')) { // @mention autocomplete
        const q = clean(url.searchParams.get('q'), 30).toLowerCase(); if (!q) return send(res, 200, { users: [] });
        return send(res, 200, { users: Object.values(db.users).filter(u => u.name.startsWith(q) || (u.display || '').toLowerCase().startsWith(q)).sort((a, b) => rep(b) - rep(a)).slice(0, 6).map(u => ({ name: u.name, display: u.display || '', rep: rep(u), hue: u.hue, avatar: u.avatar || '' })) });
      }
      if (M('GET', '/api/discover')) { // Explore: what's hot this week across the whole site
        const wk = Date.now() - 7 * DAY, recent = Object.values(db.posts).filter(x => !x.parent && !x.deleted && x.created > wk);
        const tags = {}; recent.forEach(x => (x.tags || []).forEach(g => { tags[g] = (tags[g] || 0) + 1 + x.votes.length * .3; }));
        const auth = {}; recent.forEach(x => { auth[x.author] = (auth[x.author] || 0) + payoutOf(x) + x.votes.length * .05; });
        const comm = {}; recent.forEach(x => { if (x.community) comm[x.community] = (comm[x.community] || 0) + 1 + x.votes.length * .2; });
        return send(res, 200, {
          tags: Object.entries(tags).sort((a, b) => b[1] - a[1]).slice(0, 24).map(([tag, score]) => ({ tag, score: Math.round(score) })),
          authors: Object.entries(auth).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([n]) => db.users[n]).filter(Boolean).map(u => userPub(u, me)),
          communities: Object.entries(comm).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id]) => db.communities[id]).filter(Boolean).map(c => ({ id: c.id, title: c.title, hue: c.hue, about: c.about, subs: c.subs.length })),
          top: recent.sort((a, b) => payoutOf(b) - payoutOf(a)).slice(0, 6).map(x => postPub(x, me)),
          waves: Object.values(db.posts).filter(x => x.wave && !x.deleted).sort((a, b) => b.votes.length - a.votes.length || b.created - a.created).slice(0, 5).map(x => postPub(x, me)) });
      }
      if (M('POST', '/api/image-hive')) { // image upload for people logged in with Hive (no Honeycomb account): limited per address
        if (limited('imgip:' + String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0], 30, 3600e3)) return send(res, 429, { error: 'Too many uploads. Try again in an hour.' });
        const chunks = []; let n = 0; for await (const c of req) { n += c.length; if (n > 6e6) return send(res, 413, { error: 'Images can be up to 6 MB.' }); chunks.push(c); }
        const buf = Buffer.concat(chunks), sig = buf.slice(0, 12).toString('hex');
        const ext = sig.startsWith('89504e47') ? 'png' : sig.startsWith('ffd8ff') ? 'jpg' : sig.startsWith('47494638') ? 'gif' : sig.startsWith('52494646') && buf.slice(8, 12).toString() === 'WEBP' ? 'webp' : null;
        if (!ext) return send(res, 400, { error: 'Upload a PNG, JPG, GIF or WebP image.' });
        const name = id(10) + '.' + ext; fs.writeFileSync(path.join(IMG_DIR, name), buf);
        const host = String(req.headers['x-forwarded-host'] || req.headers.host), base = `${/^(localhost|127\.|\[::1\])/.test(host) ? 'http' : 'https'}://${host}`; // behind the proxy the site is always https
        return send(res, 200, { url: base + '/img/' + name });
      }      if (M('GET', '/api/search')) {
        const q = clean(url.searchParams.get('q'), 80).toLowerCase(); if (q.length < 2) return send(res, 200, { posts: [], users: [], communities: [] });
        const words = q.split(/\s+/).filter(Boolean), hit = s => words.every(w => s.includes(w));
        return send(res, 200, {
          posts: Object.values(db.posts).filter(x => !x.deleted && !x.parent && hit(`${x.title} ${x.body} ${(x.tags || []).join(' ')}`.toLowerCase())).sort((a, b) => b.created - a.created).slice(0, 30).map(x => postPub(x, me)),
          users: Object.values(db.users).filter(u => hit(`${u.name} ${u.display || ''} ${u.about || ''}`.toLowerCase())).slice(0, 10).map(u => userPub(u, me)),
          communities: Object.values(db.communities).filter(c => hit(`${c.title} ${c.about}`.toLowerCase())).slice(0, 10).map(c => ({ id: c.id, title: c.title, hue: c.hue, subs: c.subs.length })) });
      }

      if ((m = M('GET', /^\/api\/post\/([\w-]+)\/history$/))) { // every earlier version of a post, like Hive's edit history
        const x = db.posts[m[1]]; if (!x || x.deleted) return send(res, 404, { error: 'Post not found' });
        return send(res, 200, { versions: [...(x.revs || []), { at: x.edited || x.created, title: x.title, body: x.body, current: true }] });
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
        if (limited('post:' + me.name, b.parent ? 20 : b.wave ? 12 : 6, 10 * 60e3)) return send(res, 429, { error: b.parent ? 'You are commenting very fast. Take a short break.' : 'You can publish up to 6 posts every 10 minutes.' });
        const r = createPost(me, b); return send(res, r.code || 200, r.error ? { error: r.error } : { post: postPub(r.post, me, true) });
      }
      if ((m = M('POST', /^\/api\/post\/([\w-]+)\/poll$/))) {
        const x = db.posts[m[1]]; if (!x || x.deleted || !x.poll) return send(res, 404, { error: 'Poll not found' });
        if (Date.now() > x.poll.ends) return send(res, 400, { error: 'This poll has closed.' });
        const c = Number(b.choice); if (!Number.isInteger(c) || c < 0 || c >= x.poll.options.length) return send(res, 400, { error: 'Pick an option.' });
        (x.poll.votes = x.poll.votes || {})[me.name] = c; save(); return send(res, 200, { post: postPub(x, me, true) });
      }
      if ((m = M('POST', /^\/api\/post\/([\w-]+)\/bookmark$/))) {
        const x = db.posts[m[1]]; if (!x || x.deleted) return send(res, 404, { error: 'Post not found' });
        const bm = me.bookmarks = me.bookmarks || [], i = bm.indexOf(x.id); if (i >= 0) bm.splice(i, 1); else { bm.unshift(x.id); if (bm.length > 500) bm.pop(); } save(); return send(res, 200, { bookmarked: i < 0 });
      }
      if (M('GET', '/api/bookmarks')) return send(res, 200, { posts: (me.bookmarks || []).map(i => db.posts[i]).filter(x => x && !x.deleted).map(x => postPub(x, me)) });
      if (M('POST', '/api/image')) { // image upload for the editor (paste, drag and drop, or pick a file)
        if (limited('img:' + me.name, 40, 3600e3)) return send(res, 429, { error: 'Too many uploads. Try again in an hour.' });
        const chunks = []; let n = 0; for await (const c of req) { n += c.length; if (n > 6e6) return send(res, 413, { error: 'Images can be up to 6 MB.' }); chunks.push(c); }
        const buf = Buffer.concat(chunks), sig = buf.slice(0, 12).toString('hex');
        const ext = sig.startsWith('89504e47') ? 'png' : sig.startsWith('ffd8ff') ? 'jpg' : sig.startsWith('47494638') ? 'gif' : sig.startsWith('52494646') && buf.slice(8, 12).toString() === 'WEBP' ? 'webp' : null;
        if (!ext) return send(res, 400, { error: 'Upload a PNG, JPG, GIF or WebP image.' });
        const name = id(10) + '.' + ext; fs.writeFileSync(path.join(IMG_DIR, name), buf);
        const host = String(req.headers['x-forwarded-host'] || req.headers.host), base = `${/^(localhost|127\.|\[::1\])/.test(host) ? 'http' : 'https'}://${host}`; // behind the proxy the site is always https
        return send(res, 200, { url: base + '/img/' + name });
      }
      // drafts, saved on the server (open them on any device) and optionally scheduled
      if (M('GET', '/api/drafts')) return send(res, 200, { drafts: Object.values(db.drafts).filter(d => d.owner === me.name).sort((a, b) => (a.at || 9e15) - (b.at || 9e15) || b.updated - a.updated) });
      if (M('POST', '/api/drafts')) {
        if (b.at) { const at = +new Date(b.at); if (!(at > Date.now() + 30e3) || at > Date.now() + 30 * DAY) return send(res, 400, { error: 'Pick a time between now and 30 days from now.' });
          if (clean(b.title, 255).length < 3 || clean(b.body, 60000).length < 2) return send(res, 400, { error: 'Scheduled posts need a title and some text.' }); }
        let d = b.id && db.drafts[b.id]; if (d && d.owner !== me.name) return send(res, 404, { error: 'Draft not found' });
        if (!d) { if (Object.values(db.drafts).filter(x => x.owner === me.name).length >= 50) return send(res, 400, { error: 'You have 50 drafts. Delete some first.' }); d = db.drafts[id(7)] = { owner: me.name }; d.id = Object.keys(db.drafts).find(k => db.drafts[k] === d); }
        Object.assign(d, { title: clean(b.title, 255), body: clean(b.body, 60000), tags: clean(b.tags, 300), community: b.community && db.communities[b.community] ? b.community : '', payout: ['50', '100', 'decline'].includes(b.payout) ? b.payout : '50', beneficiaries: Array.isArray(b.beneficiaries) ? b.beneficiaries.slice(0, 8) : [], updated: Date.now(), error: undefined });
        d.at = b.at ? +new Date(b.at) : undefined;
        save(); return send(res, 200, { draft: d });
      }
      if ((m = M('DELETE', /^\/api\/drafts\/([\w-]+)$/))) { const d = db.drafts[m[1]]; if (!d || d.owner !== me.name) return send(res, 404, { error: 'Draft not found' }); delete db.drafts[d.id]; save(); return send(res, 200, { ok: true }); }
      if ((m = M('PATCH', /^\/api\/post\/([\w-]+)$/))) {
        const x = db.posts[m[1]]; if (!x || x.deleted || x.author !== me.name) return send(res, 404, { error: 'Post not found' }); if (x.paid) return send(res, 400, { error: 'Paid-out posts can no longer be edited.' });
        (x.revs = x.revs || []).push({ at: x.edited || x.created, title: x.title, body: x.body }); if (x.revs.length > 20) x.revs.shift();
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
        if (w !== 0 && !useRc(me, 'vote')) return send(res, 400, { error: 'Not enough Resource Credits to vote. They recharge over 5 days.' });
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
      // ----- delegation
      if (M('POST', '/api/wallet/delegate')) {
        const to = clean(b.to, 16).toLowerCase().replace(/^@/, ''), a = Math.round(+b.amount * 1000) / 1000; if (!db.users[to] || to === me.name) return send(res, 400, { error: 'Check the account name.' });
        const t = db.users[to]; t.delIn = t.delIn || {}; const cur = t.delIn[me.name] || 0;
        if (!(a >= 0)) return send(res, 400, { error: 'Enter an amount (0 removes the delegation).' });
        if (a > cur && a - cur > effPower(me) - 0.001) return send(res, 400, { error: `You can delegate up to ${(effPower(me) + cur).toFixed(3)} HP.` });
        if (a < cur) { (me.delReturning = me.delReturning || []).push({ amount: r3(cur - a), at: Date.now() + 5 * DAY }); } // like Hive: removed delegation comes back after 5 days
        if (a > 0) t.delIn[me.name] = a; else delete t.delIn[me.name];
        (me.history = me.history || []).unshift({ at: Date.now(), text: a ? `Delegated ${a.toFixed(3)} HP to @${to}` : `Removed delegation to @${to} (comes back in 5 days)` }); if (a > cur) notify(to, { type: 'delegation', from: me.name, amount: a });
        save(); return send(res, 200, { ok: true });
      }
      // ----- promote: burn Honey Dollars to list a post in Promoted
      if ((m = M('POST', /^\/api\/post\/([\w-]+)\/promote$/))) {
        const x = db.posts[m[1]], a = Math.round(+b.amount * 1000) / 1000; if (!x || x.deleted || x.parent) return send(res, 404, { error: 'Post not found' });
        if (!(a >= 0.001) || (me.dollars || 0) < a) return send(res, 400, { error: 'Not enough Honey Dollars.' }); me.dollars = r3(me.dollars - a); x.promoted = r3((x.promoted || 0) + a);
        (me.history = me.history || []).unshift({ at: Date.now(), text: `Promoted "${x.title}" with ${a.toFixed(3)} HD (burned)` }); save(); return send(res, 200, { promoted: x.promoted });
      }
      // ----- witnesses
      if (M('POST', '/api/witness')) { const url = clean(b.url, 200); if (url.length < 5) return send(res, 400, { error: 'Say what your node does or link your announcement post.' }); db.witnesses[me.name] = { name: me.name, url, created: Date.now(), missed: 0 }; save(); return send(res, 200, { ok: true }); }
      if ((m = M('POST', /^\/api\/witness\/([a-z0-9-]+)\/vote$/))) {
        if (!db.witnesses[m[1]]) return send(res, 404, { error: 'Witness not found' }); me.witVotes = me.witVotes || []; const i = me.witVotes.indexOf(m[1]);
        if (i < 0 && me.witVotes.length >= 30) return send(res, 400, { error: 'You can vote for up to 30 witnesses.' }); i < 0 ? me.witVotes.push(m[1]) : me.witVotes.splice(i, 1); save(); return send(res, 200, { voted: i < 0, left: 30 - me.witVotes.length });
      }
      // ----- proposals (community fund)
      if (M('POST', '/api/proposal')) {
        const title = clean(b.title, 120), daily = Math.round(+b.daily * 1000) / 1000, days = Math.max(1, Math.min(365, Math.round(+b.days || 30))), receiver = clean(b.receiver, 16).toLowerCase().replace(/^@/, '') || me.name;
        if (title.length < 5) return send(res, 400, { error: 'Give the proposal a clear title.' }); if (!(daily > 0 && daily <= 500)) return send(res, 400, { error: 'Daily pay: between 0.001 and 500 HD.' }); if (!db.users[receiver]) return send(res, 400, { error: 'Receiver account not found.' });
        if ((me.dollars || 0) < 10) return send(res, 400, { error: 'Creating a proposal costs 10 HD (burned, like on Hive).' }); me.dollars = r3(me.dollars - 10);
        const pid = 'p' + (Object.keys(db.proposals).length + 1) + id(2); db.proposals[pid] = { id: pid, title, receiver, daily, start: Date.now(), end: Date.now() + days * DAY, creator: me.name, link: clean(b.link, 200), created: Date.now() }; save(); return send(res, 200, { id: pid });
      }
      if ((m = M('POST', /^\/api\/proposal\/([\w-]+)\/vote$/))) { if (!db.proposals[m[1]]) return send(res, 404, { error: 'Proposal not found' }); me.propVotes = me.propVotes || []; const i = me.propVotes.indexOf(m[1]); i < 0 ? me.propVotes.push(m[1]) : me.propVotes.splice(i, 1); save(); return send(res, 200, { voted: i < 0 }); }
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
    if (p.startsWith('/img/')) { const n = p.slice(5); if (!/^[\w-]+\.(png|jpg|gif|webp)$/.test(n) || !fs.existsSync(path.join(IMG_DIR, n))) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[n.split('.')[1]], 'Cache-Control': 'public, max-age=31536000, immutable' }); return fs.createReadStream(path.join(IMG_DIR, n)).pipe(res); }
    let f = path.normalize(path.join(PUB, p));
    if (!f.startsWith(PUB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(PUB, 'index.html');
    const ext = path.extname(f); let buf = fs.readFileSync(f);
    if (ext === '.html') buf = Buffer.from(buf.toString().replace(/(src|href)="(\/[\w./-]+\.(?:js|css))"/g, `$1="$2?v=${ASSET_V}"`)); // new deploys never load stale scripts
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
