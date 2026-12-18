// Honeycomb on the real Hive blockchain (like hive.blog, PeakD and Ecency).
// Everything is read straight from public Hive API nodes, and everything you do (vote, post, comment,
// follow, reblog, join a community, send, power up/down, delegate, claim rewards, vote for witnesses and
// proposals) is signed by YOUR Hive Keychain. Honeycomb never sees or stores your keys.
(function () {
  const NODES = ['https://api.hive.blog', 'https://api.deathwing.me', 'https://api.openhive.network', 'https://techcoderx.com'];
  let node = 0;
  async function rpc(method, params) {
    let last;
    for (let i = 0; i < NODES.length; i++) {
      const url = NODES[(node + i) % NODES.length];
      try {
        const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 12000);
        const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: ctl.signal });
        clearTimeout(t); const j = await r.json(); if (j.error) throw new Error(j.error.message || 'Hive node error');
        node = (node + i) % NODES.length; return j.result;
      } catch (e) { last = e; }
    }
    throw new Error('The Hive network is not answering right now. Try again in a moment. (' + (last && last.message) + ')');
  }
  const H = window.HIVE = { rpc };
  const user = () => (localStorage.getItem('hc_hive_tok') && localStorage.getItem('hc_hive_user')) || '';
  const ME = () => { try { return JSON.parse(localStorage.getItem('hc_hive_me') || '{}'); } catch (_) { return {}; } };
  async function hapi(path, opts = {}) { // Honeycomb's own member API (invites, referrals)
    const r = await fetch('/api/hive/' + path, { method: opts.method || (opts.body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', 'X-Hive-Token': localStorage.getItem('hc_hive_tok') || '' }, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const j = await r.json().catch(() => ({})); if (r.status === 401 && path !== 'login') { ['hc_hive_tok', 'hc_hive_user', 'hc_hive_me'].forEach(k => localStorage.removeItem(k)); }
    if (!r.ok) { const e = new Error(j.error || 'Something went wrong'); e.data = j; throw e; } return j;
  }
  const INF = () => (typeof INFO !== 'undefined' ? INFO : {});
  // Reward split for everything you post through Honeycomb: your inviter gets their share forever, and the app gets its share.
  async function shares() {
    const me = ME(), out = [], I = INF();
    if (me.inviter && me.inviter !== user() && me.refPct > 0) out.push({ account: me.inviter, weight: Math.round(me.refPct * 100) });
    if (I.hiveBeneficiary && I.hiveBeneficiaryPct > 0 && I.hiveBeneficiary !== user() && !out.some(x => x.account === I.hiveBeneficiary)) out.push({ account: I.hiveBeneficiary, weight: Math.round(I.hiveBeneficiaryPct * 100) });
    if (out.length) { const ex = await rpc('condenser_api.get_accounts', [out.map(x => x.account)]).catch(() => null); if (ex) { const ok = new Set(ex.map(a => a.name)); for (let i = out.length - 1; i >= 0; i--) if (!ok.has(out[i].account)) out.splice(i, 1); } }
    return out.sort((a, b) => (a.account < b.account ? -1 : 1)); // Hive needs them in name order
  }
  const optsFor = async (permlink, payout = '50') => JSON.stringify({ author: user(), permlink, max_accepted_payout: payout === '0' ? '0.000 HBD' : '1000000.000 HBD', percent_hbd: payout === '100' ? 0 : 10000, allow_votes: true, allow_curation_rewards: true, extensions: (b => (b.length ? [[0, { beneficiaries: b }]] : []))(await shares()) });
  H.shares = shares;
  const kc = () => window.hive_keychain;
  const tdate = s => Date.parse(String(s).endsWith('Z') ? s : s + 'Z');
  const num = s => parseFloat(String(s || '0')) || 0;
  const fmt3 = n => (+n || 0).toLocaleString(undefined, { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const HREF = s => s.replace(/href="\/@/g, 'href="/hive/@').replace(/href="\/trending\//g, 'href="/hive/trending/');
  let GP = null; const gprops = async () => GP || (GP = await rpc('condenser_api.get_dynamic_global_properties', []));
  const vestsToHp = async v => { const g = await gprops(); return num(v) * num(g.total_vesting_fund_hive) / num(g.total_vesting_shares); };
  const hpToVests = async hp => { const g = await gprops(); return hp * num(g.total_vesting_shares) / num(g.total_vesting_fund_hive); };

  // ---------- safe rendering of Hive posts (Markdown plus a small, safe subset of HTML) ----------
  const OK_TAGS = new Set(['p', 'br', 'b', 'i', 'strong', 'em', 'u', 'center', 'div', 'span', 'img', 'a', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'hr', 'sup', 'sub', 'pre', 'code', 'del', 's', 'strike', 'small', 'big', 'figure', 'figcaption']);
  const OK_CLASS = /^(pull-left|pull-right|text-justify|text-center|text-left|text-right|phishy)$/;
  function sanitizeTag(tag, attrs, closing) {
    tag = tag.toLowerCase(); if (!OK_TAGS.has(tag)) return '';
    if (closing) return tag === 'br' || tag === 'img' || tag === 'hr' ? '' : `</${tag}>`;
    const get = n => { const m = attrs.match(new RegExp(n + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i')); return m ? (m[2] ?? m[3] ?? m[4]) : null; };
    if (tag === 'img') { const src = get('src'); return src && /^https:\/\//i.test(src) ? `<img src="${src.replace(/"/g, '%22')}" alt="${(get('alt') || '').replace(/[<>"]/g, '')}" loading="lazy">` : ''; }
    if (tag === 'a') { const href = get('href'); if (!href) return '<a>'; if (/^https?:\/\//i.test(href)) return `<a href="${href.replace(/"/g, '%22')}" target="_blank" rel="noopener nofollow ugc">`; if (/^\/(@|trending)/.test(href)) return `<a href="/hive${href.replace(/"/g, '')}" data-nav>`; return '<a>'; }
    const cls = (get('class') || '').split(/\s+/).filter(c => OK_CLASS.test(c)).join(' ');
    return `<${tag}${cls ? ` class="${cls}"` : ''}>`;
  }
  function body(src) {
    const keep = []; let s = String(src || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|iframe|object|embed)[\s\S]*?<\/\1>/gi, '');
    s = s.replace(/<(\/?)([a-z][a-z0-9]*)\b([^>]*)>/gi, (m, c, tag, attrs) => { keep.push(sanitizeTag(tag, attrs, !!c)); return `\u0001${keep.length - 1}\u0001`; });
    let html = window.md(s).replace(/\u0001(\d+)\u0001/g, (_, i) => keep[i]);
    return HREF(html);
  }
  H.body = body;

  // ---------- Keychain: every action is signed by the user's own wallet ----------
  function needKeychain() {
    if (kc()) return false;
    modal(`<h3>Hive Keychain needed</h3><p>To vote, post or use your wallet you need <b>Hive Keychain</b>, the safe Hive wallet. Your keys stay in Keychain; Honeycomb never sees them.</p>
      <ul><li>On a computer: install the Hive Keychain browser extension, then reload this page.</li><li>On a phone: open Honeycomb inside the Hive Keychain app's browser.</li><li>No Hive account yet? You can create a free one on Ecency or with Hive Keychain.</li></ul>
      <div class="row"><a class="btn go" href="https://hive-keychain.com" target="_blank" rel="noopener">Get Hive Keychain</a><a class="btn ghost" href="https://ecency.com/signup" target="_blank" rel="noopener">Create a Hive account</a><button class="btn ghost" id="kx">Close</button></div>`);
    $('#kx').onclick = closeModal; return true;
  }
  const kcall = (fn, ...args) => new Promise((res, rej) => { if (needKeychain()) return rej(new Error('Hive Keychain is not installed.')); kc()[fn](...args, r => r && r.success ? res(r) : rej(new Error((r && (r.message || r.error)) || 'Cancelled in Keychain'))); });
  function needLogin() { if (user()) return false; login(); return true; }
  function login(code = '') { if (typeof code !== 'string') code = '';
    const I = INF();
    modal(`<h3>Log in with Hive</h3><p class="dim">Honeycomb is invite-only: members join with an invite link. You confirm in Hive Keychain; no password is typed here.</p>
      <label class="lab">Hive username <input id="hu" type="text" autocomplete="username" placeholder="yourname" maxlength="16"></label>
      ${code ? '' : `<details class="small"><summary>I have an invite link</summary><label class="lab">Invite link or code <input id="hcode" type="text" placeholder="https://…/hive/join/…"></label></details>`}
      <div class="row"><button class="btn go" id="hl">Log in with Keychain</button><button class="btn ghost" id="hx">Cancel</button></div>
      <p class="dim small" id="hmsg"></p>`);
    $('#hx').onclick = closeModal;
    $('#hl').onclick = async () => {
      const u = $('#hu').value.trim().toLowerCase().replace(/^@/, ''); if (!/^[a-z][a-z0-9.-]{2,15}$/.test(u)) return toast('Type your Hive username.');
      const c = code || ($('#hcode') ? $('#hcode').value.trim().split('/').pop() : '');
      try { const acc = await rpc('condenser_api.get_accounts', [[u]]); if (!acc.length) return toast('No Hive account called @' + u);
        const { nonce } = await hapi('challenge', { body: {} });
        const r = await kcall('requestSignBuffer', u, `Log in to Honeycomb as @${u} (${nonce})`, 'Posting');
        const j = await hapi('login', { body: { user: u, nonce, sig: r.result, invite: c } });
        localStorage.setItem('hc_hive_tok', j.token); localStorage.setItem('hc_hive_user', u); localStorage.setItem('hc_hive_me', JSON.stringify(j));
        closeModal(); toast(j.inviter && c ? `Welcome to Honeycomb! You were invited by @${j.inviter}.` : 'Logged in as @' + u); if (location.pathname.startsWith('/hive/join')) history.replaceState(null, '', '/hive'); hHeader(); hRoute();
      } catch (e) { if (e.data && e.data.needInvite) $('#hmsg').innerHTML = `<b>${esc(e.message)}</b><br>Already have a link? Open it, or paste it under “I have an invite link”.`; else toast(e.message); }
    };
  }
  H.logout = () => { hapi('logout', { body: {} }).catch(() => {}); ['hc_hive_tok', 'hc_hive_user', 'hc_hive_me'].forEach(k => localStorage.removeItem(k)); hHeader(); hRoute(); };

  // ---------- page frame ----------
  const side = () => `<div class="card side"><a href="/hive" data-nav>🔥 Trending</a><a href="/hive/created" data-nav>🆕 New</a><a href="/hive/hot" data-nav>🌶️ Hot</a>${user() ? `<a href="/hive/feed" data-nav>🏠 My feed</a><a href="/hive/@${user()}" data-nav>👤 My blog</a><a href="/hive/@${user()}/wallet" data-nav>👛 Wallet</a><a href="/hive/notifications" data-nav>🔔 Notifications <b class="nbadge" id="hunread" hidden></b></a><a href="/hive/invites" data-nav>🎟️ Invite friends</a>` : ''}<a href="/hive/communities" data-nav>🐝 Communities</a><a href="/hive/witnesses" data-nav>🛡️ Witnesses</a><a href="/hive/proposals" data-nav>🗳️ Proposals</a></div>
    <div class="card side hivenote"><b>⛓️ Real Hive blockchain</b><p class="dim small">Votes, posts and rewards here are real HIVE and HBD. Want to practise first? Try the <a href="/trending" data-nav style="display:inline;padding:0">Honeycomb sandbox</a> (no real money).</p></div>`;
  const frame = (main, right = '') => { $('#view').innerHTML = `<div class="layout"><aside class="left">${side()}</aside><section>${main}</section><aside class="right">${right}</aside></div>`; unread(); };
  let unreadAt = 0, unreadN = 0;
  async function unread() { // unread count like hive.blog's bell
    if (!user()) return; if (Date.now() - unreadAt > 60000) { unreadAt = Date.now(); try { unreadN = (await rpc('bridge.unread_notifications', { account: user() })).unread || 0; } catch (_) {} }
    [...document.querySelectorAll('#hunread,#hbell b')].forEach(b => { b.textContent = unreadN > 99 ? '99+' : unreadN; b.hidden = !unreadN; });
  }
  function hHeader() {
    const r = $('#right'); if (!r || !document.body.classList.contains('onhive')) return;
    const u = user();
    r.innerHTML = u ? `<a class="btn go small" href="/hive/write" data-nav>✍️ Write</a><a class="bell" id="hbell" href="/hive/notifications" data-nav aria-label="Notifications">🔔<b hidden></b></a><button class="avbtn" id="hmb" aria-label="Account menu"><img class="av sm" src="https://images.hive.blog/u/${u}/avatar/small" alt=""></button>` : `<button class="btn go small" id="hli">Log in with Hive</button>`;
    if (u) $('#hmb').onclick = () => { $('.menu')?.remove(); document.body.insertAdjacentHTML('beforeend', `<div class="menu"><a href="/hive/@${u}" data-nav>@${u}</a><a href="/hive/@${u}/wallet" data-nav>Wallet</a><a href="/hive/notifications" data-nav>Notifications</a><a href="/hive/bookmarks" data-nav>Bookmarks</a><a href="/hive/invites" data-nav>Invite friends</a><button id="hthm">${document.documentElement.classList.contains('dark') ? '☀️ Light mode' : '🌙 Dark mode'}</button><button id="hlo">Log out</button></div>`); $('#hlo').onclick = () => { $('.menu').remove(); H.logout(); };
      $('#hthm').onclick = () => { const d = document.documentElement.classList.toggle('dark'); try { localStorage.setItem('hc_theme', d ? 'dark' : 'light'); } catch (_) {} $('.menu')?.remove(); }; };
    else $('#hli').onclick = () => login();
  }
  H.header = hHeader;

  // ---------- posts ----------
  const thumb = p => { const m = p.json_metadata || {}; const im = (m.image && m.image[0]) || (String(p.body).match(/https:\/\/[^\s)"']+\.(?:png|jpe?g|gif|webp)/i) || [])[0]; return im ? `https://images.hive.blog/320x200/${im}` : ''; };
  const excerpt = b => String(b || '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, '').replace(/[#*>_`~|-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
  const pay = p => p.is_paidout ? num(p.author_payout_value) + num(p.curator_payout_value) : num(p.pending_payout_value) || +p.payout || 0;
  const purl = p => `/hive/@${p.author}/${p.permlink}`;
  const voted = p => { const u = user(); const v = u && (p.active_votes || []).find(x => x.voter === u); return v ? Math.sign(+v.rshares || +v.percent || 1) : 0; };
  function vbar(p) {
    const v = voted(p), paid = p.is_paidout || (p.payout_at && tdate(p.payout_at) < Date.now());
    return `<div class="vbar"><button class="vote up ${v > 0 ? 'on' : ''}" data-hv="${p.author}/${p.permlink}" aria-label="Upvote" ${paid ? 'disabled' : ''}><svg viewBox="0 0 20 20"><path d="M10 3l7 9h-4v5H7v-5H3z"/></svg></button>
      <button class="vote down ${v < 0 ? 'on' : ''}" data-hd="${p.author}/${p.permlink}" aria-label="Downvote" ${paid ? 'disabled' : ''}><svg viewBox="0 0 20 20"><path d="M10 17l-7-9h4V3h6v5h4z"/></svg></button>
      <button class="payout ${pay(p) > 0 ? 'has' : ''} ${paid ? 'paid' : ''}" data-hp="${p.author}/${p.permlink}">$${pay(p).toFixed(2)}</button>
      <span class="vcount">${(p.stats && p.stats.total_votes) ?? (p.active_votes || []).length} votes</span></div>`;
  }
  function card(p) {
    const im = thumb(p), rep = Math.floor(p.author_reputation || 25);
    return `<article class="card post" data-hk="${p.author}/${p.permlink}">
      <div class="meta"><img class="av sm" src="https://images.hive.blog/u/${p.author}/avatar/small" alt="" loading="lazy"><a class="ulink" href="/hive/@${p.author}" data-nav>@${esc(p.author)}</a> <span class="rep">${rep}</span>${p.community_title ? ` in <a href="/hive/c/${p.community}" data-nav>${esc(p.community_title)}</a>` : ''} · <span class="dim">${ago(tdate(p.created))}</span>${p.reblogged_by && p.reblogged_by.length ? ` · <span class="dim">🔁 ${esc(p.reblogged_by[0])}</span>` : ''}</div>
      <a class="body" href="${purl(p)}" data-nav>${im ? `<img class="thumb" src="${esc(im)}" alt="" loading="lazy">` : ''}<div><h2>${esc(p.title)}</h2><p>${esc(excerpt(p.body))}</p></div></a>
      <div class="foot">${vbar(p)}<a class="dim" href="${purl(p)}#comments" data-nav>💬 ${p.children}</a></div></article>`;
  }
  const keyOf = p => p.author + '/' + p.permlink;
  function bind(scope, list) {
    const find = k => list.find(p => keyOf(p) === k);
    scope.querySelectorAll('[data-hv],[data-hd]').forEach(b => b.onclick = async () => {
      if (needLogin()) return; const k = b.dataset.hv || b.dataset.hd, p = find(k), down = !!b.dataset.hd; if (!p) return;
      const cur = voted(p); let w = down ? -10000 : 10000;
      if (cur === Math.sign(w)) w = 0; // tapping again removes the vote
      else { const pct = await pickWeight(down); if (pct === null) return; w = (down ? -pct : pct) * 100; }
      try { await kcall('requestVote', user(), p.permlink, p.author, w); toast(w === 0 ? 'Vote removed' : down ? `Downvoted ${-w / 100}%` : `Upvoted ${w / 100}%`);
        const np = await rpc('bridge.get_post', { author: p.author, permlink: p.permlink, observer: user() }); Object.assign(p, np);
        b.closest('.vbar').outerHTML = vbar(p); bind(scope, list); } catch (e) { toast(e.message); }
    });
    scope.querySelectorAll('[data-hp]').forEach(b => b.onclick = () => payoutPop(b, find(b.dataset.hp)));
  }
  function pickWeight(down = false) {
    const key = down ? 'hc_hive_dw' : 'hc_hive_w';
    return new Promise(res => { const last = +localStorage.getItem(key) || 100;
      modal(`<h3>${down ? 'Downvote' : 'Upvote'}</h3><p class="dim">${down ? 'Downvotes lower the rewards of a post you think is spam, plagiarism or overpaid. They use your separate downvote power.' : 'How strong? Stronger votes give more reward and use more of your voting power.'}</p><input type="range" id="vw" min="1" max="100" value="${last}"><p class="big" id="vwo">${last}%</p><div class="row"><button class="btn go" id="vok">Vote</button><button class="btn ghost" id="vx">Cancel</button></div>`);
      $('#vw').oninput = () => { $('#vwo').textContent = $('#vw').value + '%'; };
      $('#vok').onclick = () => { localStorage.setItem(key, $('#vw').value); closeModal(); res(+$('#vw').value); }; $('#vx').onclick = () => { closeModal(); res(null); }; });
  }
  function payoutPop(b, p) {
    if (!p) return; $('.pop')?.remove(); const r = b.getBoundingClientRect(), paid = p.is_paidout;
    const bens = (p.beneficiaries || []).map(x => `${x.account} ${x.weight / 100}%`).join(', ');
    document.body.insertAdjacentHTML('beforeend', `<div class="pop card" style="left:${Math.min(innerWidth - 300, r.left + scrollX)}px;top:${r.bottom + scrollY + 6}px">
      ${paid ? `<p>Paid: <b>$${pay(p).toFixed(3)}</b><br>Author $${num(p.author_payout_value).toFixed(3)} · Curators $${num(p.curator_payout_value).toFixed(3)}</p>` : `<p>Pending payout: <b>$${pay(p).toFixed(3)}</b><br>Pays out ${until(tdate(p.payout_at))}</p><p class="dim small">About half goes to the author and half to the curators who voted.</p>`}
      ${bens ? `<p class="dim small">Beneficiaries: ${esc(bens)}</p>` : ''}${p.max_accepted_payout && num(p.max_accepted_payout) === 0 ? '<p class="dim small">Payout declined by the author</p>' : ''}</div>`);
    setTimeout(() => document.addEventListener('click', function f(e) { if (!e.target.closest('.pop')) { $('.pop')?.remove(); document.removeEventListener('click', f); } }), 0);
  }

  // ---------- feeds ----------
  async function hFeed(sort = 'trending', tag = '', comm = '') {
    const sorts = [['trending', 'Trending'], ['hot', 'Hot'], ['created', 'New'], ['payout', 'Payouts'], ...(user() && !comm && !tag ? [['feed', 'My feed']] : [])];
    const base = comm ? `/hive/c/${comm}` : '/hive';
    let head = `<div class="hivebar">⛓️ You are on the <b>Hive blockchain</b>. Rewards are real HIVE and HBD.</div>`;
    if (comm) { const c = await rpc('bridge.get_community', { name: comm, observer: user() || undefined }); head += `<div class="card chead"><div><h1>${esc(c.title)}</h1><p class="dim">${esc(c.about || '')}</p><small class="dim">${c.subscribers} members · ${c.num_authors} active authors</small></div><button class="btn ${c.context && c.context.subscribed ? 'ghost' : 'go'}" id="hsub">${c.context && c.context.subscribed ? 'Joined ✓' : 'Join'}</button></div>`; }
    frame(`${head}<h1 class="ftitle">${tag ? '#' + esc(tag) : comm ? '' : 'Posts'}</h1><div class="sorts">${sorts.map(([k, l]) => `<a href="${k === 'feed' ? '/hive/feed' : `${base}/${k}${tag ? '/' + tag : ''}`}" data-nav class="${k === sort ? 'on' : ''}">${l}</a>`).join('')}</div><div id="list"><p class="dim pad">Loading from Hive…</p></div><button class="btn ghost" id="more" hidden>Load more</button>`, `<div class="card side" id="htags"></div>`);
    if (comm && $('#hsub')) $('#hsub').onclick = async () => { if (needLogin()) return; const join = $('#hsub').textContent === 'Join'; try { await kcall('requestCustomJson', user(), 'community', 'Posting', JSON.stringify([join ? 'subscribe' : 'unsubscribe', { community: comm }]), join ? 'Join community' : 'Leave community'); toast(join ? 'Joined' : 'Left'); $('#hsub').textContent = join ? 'Joined ✓' : 'Join'; $('#hsub').className = 'btn ' + (join ? 'ghost' : 'go'); } catch (e) { toast(e.message); } };
    rpc('condenser_api.get_trending_tags', ['', 20]).then(t => { const el = $('#htags'); if (el) el.innerHTML = `<h3>Trending tags</h3><div class="tags">${t.filter(x => x.name && !x.name.startsWith('hive-')).slice(0, 16).map(x => `<a href="/hive/trending/${x.name}" data-nav>#${esc(x.name)}</a>`).join('')}</div>`; }).catch(() => {});
    let all = [], lastP = null;
    const load = async () => {
      const params = { limit: 20, observer: user() || undefined, ...(lastP ? { start_author: lastP.author, start_permlink: lastP.permlink } : {}) };
      const list = sort === 'feed' ? await rpc('bridge.get_account_posts', { sort: 'feed', account: user(), ...params }) : await rpc('bridge.get_ranked_posts', { sort, tag: comm || tag || '', ...params });
      const fresh = lastP ? list.slice(1) : list; all = all.concat(fresh); lastP = list[list.length - 1];
      const html = fresh.filter(p => !(p.stats && p.stats.hide)).map(card).join('');
      if (all.length === fresh.length) $('#list').innerHTML = html || '<div class="card empty">Nothing here yet.</div>'; else $('#list').insertAdjacentHTML('beforeend', html);
      bind($('#list'), all); $('#more').hidden = list.length < 20;
    };
    $('#more').onclick = () => load().catch(e => toast(e.message)); await load();
  }

  // ---------- one post with its comments ----------
  async function hPost(author, permlink) {
    frame('<p class="dim pad">Loading from Hive…</p>');
    const disc = await rpc('bridge.get_discussion', { author, permlink, observer: user() || undefined });
    const P = disc[author + '/' + permlink]; if (!P) throw new Error('Post not found on Hive.');
    const all = Object.values(disc), tags = (P.json_metadata && P.json_metadata.tags) || [], isComment = P.depth > 0;
    const marks = JSON.parse(localStorage.getItem('hc_hive_marks') || '[]'), bm = marks.includes(keyOf(P));
    const tree = (k, d) => (disc[k] ? disc[k].replies : []).map(c => disc[c]).filter(Boolean).sort((a, b) => pay(b) - pay(a) || tdate(a.created) - tdate(b.created)).map(c => `<div class="cmt" style="--d:${Math.min(d, 6)}" data-hk="${keyOf(c)}">
      <div class="meta"><img class="av sm" src="https://images.hive.blog/u/${c.author}/avatar/small" alt="" loading="lazy"><a class="ulink" href="/hive/@${c.author}" data-nav>@${c.author}</a> <span class="rep">${Math.floor(c.author_reputation || 25)}</span> · <a class="dim" href="${purl(c)}" data-nav>${ago(tdate(c.created))}</a></div>
      <div class="md">${body(c.body)}</div><div class="foot">${vbar(c)}<button class="linkish" data-hr="${keyOf(c)}">Reply</button></div><div class="replybox" data-rb="${keyOf(c)}"></div>${tree(keyOf(c), d + 1)}</div>`).join('');
    frame(`<article class="article">
      ${isComment ? `<div class="card note">This is a comment. <a href="/hive/@${P.parent_author}/${P.parent_permlink}" data-nav>Open the parent post</a></div>` : ''}
      ${isComment ? '' : `<h1>${esc(P.title)}</h1>`}<div class="meta"><img class="av" src="https://images.hive.blog/u/${P.author}/avatar/small" alt=""><div><a class="ulink" href="/hive/@${P.author}" data-nav>@${esc(P.author)}</a> <span class="rep">${Math.floor(P.author_reputation || 25)}</span><br><small class="dim">${ago(tdate(P.created))}${P.community_title ? ` in <a href="/hive/c/${P.community}" data-nav>${esc(P.community_title)}</a>` : ''} · ${Math.max(1, Math.round(String(P.body).split(/\s+/).length / 230))} min read${P.json_metadata && P.json_metadata.app ? ` · via ${esc(String(P.json_metadata.app).split('/')[0])}` : ''}</small></div></div>
      <div class="md">${body(P.body)}</div>
      ${tags.length ? `<div class="tags">${tags.slice(0, 10).map(t => `<a href="/hive/trending/${esc(t)}" data-nav>#${esc(t)}</a>`).join('')}</div>` : ''}
      <div class="pfoot">${vbar(P)}<div class="row"><button class="btn small ghost" id="hbm">${bm ? '🔖 Saved' : '🔖 Save'}</button><button class="btn small ghost" id="hrb">🔁 Reblog</button><button class="btn small ghost" id="hsh">↗ Share</button><button class="btn small ghost" id="hlis">🔊 Listen</button><button class="btn small ghost" id="htr">🌐 Translate</button>${user() === P.author ? `<a class="btn small ghost" href="/hive/write?edit=${P.author}/${P.permlink}" data-nav>✏️ Edit</a>` : ''}</div></div>
    </article>
    <section id="comments" class="card"><h3>${P.children} comment${P.children === 1 ? '' : 's'}</h3><div class="replybox" data-rb="${keyOf(P)}"></div>${tree(keyOf(P), 0)}</section>`);
    bind($('#view'), all);
    const box = k => { const el = document.querySelector(`[data-rb="${k}"]`); if (!el) return;
      el.innerHTML = user() ? `<textarea rows="3" placeholder="Write a reply…" maxlength="20000"></textarea><div class="row"><button class="btn go small">Reply</button></div>` : `<button class="btn small" data-li>Log in with Hive to reply</button>`;
      const li = el.querySelector('[data-li]'); if (li) { li.onclick = () => login(); return; }
      el.querySelector('button').onclick = async () => { const t = el.querySelector('textarea').value.trim(); if (!t) return; const [pa, pp] = k.split('/');
        const pl = ('re-' + pa + '-' + Date.now().toString(36)).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 255);
        try { await kcall('requestPost', user(), '', t, pp, pa, JSON.stringify({ app: 'honeycomb/1.0', format: 'markdown', tags: tags.slice(0, 1) }), pl, await optsFor(pl)); toast('Reply posted to Hive'); setTimeout(() => hPost(author, permlink), 3500); } catch (e) { toast(e.message); } }; };
    box(keyOf(P)); $$('[data-hr]').forEach(b => b.onclick = () => box(b.dataset.hr));
    $('#hbm').onclick = () => { const m = JSON.parse(localStorage.getItem('hc_hive_marks') || '[]'), k = keyOf(P), i = m.indexOf(k); if (i >= 0) m.splice(i, 1); else m.unshift(k); localStorage.setItem('hc_hive_marks', JSON.stringify(m.slice(0, 300))); $('#hbm').textContent = i >= 0 ? '🔖 Save' : '🔖 Saved'; };
    $('#hrb').onclick = async () => { if (needLogin()) return; try { await kcall('requestCustomJson', user(), 'follow', 'Posting', JSON.stringify(['reblog', { account: user(), author: P.author, permlink: P.permlink }]), 'Reblog'); toast('Reblogged to your blog'); } catch (e) { toast(e.message); } };
    $('#hsh').onclick = async () => { const u = location.origin + purl(P); try { if (navigator.share) await navigator.share({ title: P.title, url: u }); else { await navigator.clipboard.writeText(u); toast('Link copied'); } } catch (_) {} };
    // Listen: read the post aloud with the browser's own voice (like Ecency's listen button)
    const say = window.speechSynthesis; if (!say) $('#hlis').remove(); else { say.cancel(); $('#hlis').onclick = () => {
      if (say.speaking) { say.cancel(); $('#hlis').textContent = '🔊 Listen'; return; }
      const txt = (P.title ? P.title + '. ' : '') + ($('.article .md').innerText || '').replace(/https?:\/\/\S+/g, '').slice(0, 30000);
      const parts = txt.match(/[^.!?\n]{1,220}[.!?\n]*/g) || [txt]; $('#hlis').textContent = '⏹ Stop';
      parts.forEach((t, i) => { const u = new SpeechSynthesisUtterance(t); u.rate = 1; if (i === parts.length - 1) u.onend = () => { const b = $('#hlis'); if (b) b.textContent = '🔊 Listen'; }; say.speak(u); }); };
      window.addEventListener('popstate', () => say.cancel(), { once: true }); }
    // Translate: open the post in Google Translate in the reader's language
    $('#htr').onclick = () => { const tl = (navigator.language || 'en').split('-')[0]; window.open(`https://translate.google.com/translate?sl=auto&tl=${tl}&u=${encodeURIComponent('https://hive.blog/@' + P.author + '/' + P.permlink)}`, '_blank', 'noopener'); };
    if (location.hash === '#comments') setTimeout(() => $('#comments').scrollIntoView(), 50);
  }

  // ---------- profiles ----------
  async function hProfile(name, tab = 'blog') {
    frame('<p class="dim pad">Loading from Hive…</p>');
    const [P, acc] = await Promise.all([rpc('bridge.get_profile', { account: name, observer: user() || undefined }), rpc('condenser_api.get_accounts', [[name]])]);
    if (!P) throw new Error('No Hive account called @' + name);
    const pr = (P.metadata && P.metadata.profile) || {}, a = acc[0], hp = await vestsToHp(a.vesting_shares);
    const tabs = [['blog', 'Blog'], ['posts', 'Posts'], ['comments', 'Comments'], ['replies', 'Replies'], ['payout', 'Payouts'], ['wallet', 'Wallet']];
    const cover = pr.cover_image && /^https:/.test(pr.cover_image) ? `style="background-image:url('https://images.hive.blog/2048x512/${esc(pr.cover_image)}')"` : '';
    frame(`<div class="phead hivecover" ${cover}><div class="pin2"><img class="av big" src="https://images.hive.blog/u/${name}/avatar" alt=""><div><h1>${esc(pr.name || name)} <span class="rep">${Math.floor(P.reputation || 25)}</span></h1><p class="dim">@${name}${pr.location ? ' · ' + esc(pr.location) : ''}</p><p>${esc(pr.about || '')}</p>
        <p class="dim small">${P.stats.followers} followers · ${P.stats.following} following · ${P.post_count} posts · ${fmt3(hp)} HP · joined ${new Date(tdate(P.created)).toLocaleDateString()}</p>${pr.website ? `<a href="${/^https?:/.test(pr.website) ? esc(pr.website) : '#'}" target="_blank" rel="noopener">${esc(pr.website)}</a>` : ''}</div></div>
        ${user() === name ? '<button class="btn ghost" id="hedit">✏️ Edit profile</button>' : ''}${user() && user() !== name ? `<button class="btn ${P.context && P.context.followed ? 'ghost' : 'go'}" id="hfol">${P.context && P.context.followed ? 'Following ✓' : 'Follow'}</button><button class="btn ghost" id="hmute">${P.context && P.context.muted ? '🔇 Muted' : 'Mute'}</button>` : ''}</div>
      <div class="sorts">${tabs.map(([k, l]) => `<a href="/hive/@${name}${k === 'blog' ? '' : '/' + k}" data-nav class="${k === tab ? 'on' : ''}">${l}</a>`).join('')}</div><div id="ptab"><p class="dim pad">Loading…</p></div>`);
    if ($('#hfol')) $('#hfol').onclick = async () => { const f = $('#hfol').textContent === 'Follow'; try { await kcall('requestCustomJson', user(), 'follow', 'Posting', JSON.stringify(['follow', { follower: user(), following: name, what: f ? ['blog'] : [] }]), f ? 'Follow' : 'Unfollow'); $('#hfol').textContent = f ? 'Following ✓' : 'Follow'; $('#hfol').className = 'btn ' + (f ? 'ghost' : 'go'); } catch (e) { toast(e.message); } };
    // Mute: hides this account's posts and replies for you on Hive front-ends (the 'ignore' follow op)
    if ($('#hmute')) $('#hmute').onclick = async () => { const m = $('#hmute').textContent === 'Mute';
      if (m && !confirm(`Mute @${name}? Their posts and replies will be hidden for you on Hive.`)) return;
      try { await kcall('requestCustomJson', user(), 'follow', 'Posting', JSON.stringify(['follow', { follower: user(), following: name, what: m ? ['ignore'] : [] }]), m ? 'Mute' : 'Unmute'); $('#hmute').textContent = m ? '🔇 Muted' : 'Mute'; if (m && $('#hfol')) { $('#hfol').textContent = 'Follow'; $('#hfol').className = 'btn go'; } toast(m ? `@${name} muted` : `@${name} unmuted`); } catch (e) { toast(e.message); } };
    if ($('#hedit')) $('#hedit').onclick = () => editProfile(name, a);
    if (tab === 'wallet') return hWallet(name, a);
    const list = await rpc('bridge.get_account_posts', { sort: tab, account: name, limit: 20, observer: user() || undefined });
    $('#ptab').innerHTML = list.map(p => p.depth ? `<div class="card cmtcard"><p class="dim small">${tab === 'replies' ? 'Reply' : 'Comment'} on <a href="/hive/@${p.parent_author}/${p.parent_permlink}" data-nav>@${p.parent_author}/${esc(p.parent_permlink.slice(0, 40))}</a> · ${ago(tdate(p.created))}</p><div class="md">${body(p.body)}</div>${vbar(p)}</div>` : card(p)).join('') || '<div class="card empty">Nothing yet.</div>';
    bind($('#ptab'), list);
  }

  // ---------- edit profile (saved on Hive as posting_json_metadata, like hive.blog's Settings) ----------
  function editProfile(name, a) {
    let meta = {}; try { meta = JSON.parse(a.posting_json_metadata || a.json_metadata || '{}'); } catch (_) {}
    const pr = meta.profile || {}, f = (id, label, v, ph = '') => `<label class="lab">${label} <input id="${id}" type="text" value="${esc(v || '')}" placeholder="${ph}" maxlength="${id === 'pa' ? 300 : 200}"></label>`;
    modal(`<h3>Edit profile</h3><p class="dim small">Saved on the Hive blockchain, so it shows on every Hive app.</p>
      ${f('pn', 'Display name', pr.name)}${f('pa', 'About', pr.about)}${f('pl', 'Location', pr.location)}${f('pw', 'Website', pr.website, 'https://')}
      ${f('pi', 'Profile picture URL', pr.profile_image, 'https://…')}${f('pc', 'Cover image URL', pr.cover_image, 'https://…')}
      <div class="row"><button class="btn small ghost" id="pup">📷 Upload picture</button><button class="btn small ghost" id="pcu">🖼️ Upload cover</button></div>
      <div class="row"><button class="btn go" id="ps">Save</button><button class="btn ghost" id="px">Cancel</button></div><input type="file" id="pfile" accept="image/*" hidden>`);
    $('#px').onclick = closeModal; let target = null;
    $('#pup').onclick = () => { target = '#pi'; $('#pfile').click(); }; $('#pcu').onclick = () => { target = '#pc'; $('#pfile').click(); };
    $('#pfile').onchange = async e => { const file = e.target.files[0]; if (!file) return; try { const r = await fetch('/api/image-hive', { method: 'POST', headers: { 'Content-Type': file.type, 'X-Hive-User': user() }, body: file }); const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Upload failed'); $(target).value = j.url; toast('Uploaded'); } catch (er) { toast(er.message); } };
    $('#ps').onclick = async () => {
      const url = v => (!v || /^https:\/\//.test(v) ? v : ''), web = $('#pw').value.trim();
      const profile = { ...pr, name: $('#pn').value.trim(), about: $('#pa').value.trim(), location: $('#pl').value.trim(), website: web && !/^https?:/.test(web) ? 'https://' + web : web, profile_image: url($('#pi').value.trim()), cover_image: url($('#pc').value.trim()), version: 2 };
      Object.keys(profile).forEach(k => profile[k] === '' && delete profile[k]);
      try { await kcall('requestBroadcast', name, [['account_update2', { account: name, json_metadata: '', posting_json_metadata: JSON.stringify({ ...meta, profile }), extensions: [] }]], 'Posting'); closeModal(); toast('Profile saved on Hive'); setTimeout(() => hProfile(name), 3500); } catch (e) { toast(e.message); }
    };
  }

  // ---------- wallet ----------
  async function hWallet(name, a) {
    const mine = user() === name, g = await gprops();
    const toHp = v => num(v) * num(g.total_vesting_fund_hive) / num(g.total_vesting_shares);
    const hp = toHp(a.vesting_shares), deleg = toHp(a.delegated_vesting_shares), recv = toHp(a.received_vesting_shares);
    const pdRate = toHp(a.vesting_withdraw_rate), pdNext = a.next_vesting_withdrawal && !a.next_vesting_withdrawal.startsWith('1969') ? tdate(a.next_vesting_withdrawal) : 0;
    const maxMana = num(a.vesting_shares) - num(a.delegated_vesting_shares) + num(a.received_vesting_shares);
    const mana = Math.min(100, ((+a.voting_manabar.current_mana) + (Date.now() / 1000 - a.voting_manabar.last_update_time) * maxMana * 1e6 / 432000) / (maxMana * 1e6) * 100);
    const rewards = num(a.reward_hive_balance) + num(a.reward_hbd_balance) + num(a.reward_vesting_hive);
    const hist = await rpc('condenser_api.get_account_history', [name, -1, 100, '114843452650291212', '0']).catch(() => rpc('condenser_api.get_account_history', [name, -1, 200]).catch(() => []));
    const ops = hist.reverse().filter(([, h]) => ['transfer', 'transfer_to_vesting', 'claim_reward_balance', 'author_reward', 'curation_reward', 'fill_vesting_withdraw', 'interest', 'transfer_to_savings', 'transfer_from_savings', 'delegate_vesting_shares'].includes(h.op[0])).slice(0, 40);
    const opText = ([, h]) => { const [t, d] = h.op; return { transfer: `${d.from === name ? 'Sent' : 'Received'} ${d.amount} ${d.from === name ? 'to @' + d.to : 'from @' + d.from}${d.memo && !d.memo.startsWith('#') ? ` — “${esc(d.memo.slice(0, 80))}”` : ''}`, transfer_to_vesting: `Powered up ${d.amount}`, claim_reward_balance: `Claimed ${d.reward_hive} · ${d.reward_hbd} · ${fmt3(toHp(d.reward_vests))} HP`, author_reward: `Author reward ${d.hbd_payout} · ${fmt3(toHp(d.vesting_payout))} HP`, curation_reward: `Curation reward ${fmt3(toHp(d.reward))} HP`, fill_vesting_withdraw: `Power down paid ${d.deposited}`, interest: `HBD interest ${d.interest}`, transfer_to_savings: `Moved ${d.amount} to savings`, transfer_from_savings: `Withdrew ${d.amount} from savings`, delegate_vesting_shares: `Delegated ${fmt3(toHp(d.vesting_shares))} HP to @${d.delegatee}` }[t] || t; };
    $('#ptab').innerHTML = `${mine && rewards > 0 ? `<div class="card note row between"><span>🎁 Rewards waiting: ${a.reward_hive_balance} · ${a.reward_hbd_balance} · ${fmt3(num(a.reward_vesting_hive))} HP</span><button class="btn go small" id="hclaim">Claim</button></div>` : ''}
      <div class="wgrid">
        <div class="card wbox"><h3>HIVE</h3><p class="big">${fmt3(num(a.balance))}</p><p class="dim small">Liquid HIVE you can send or trade.</p>${mine ? '<div class="row"><button class="btn small" data-w="send:HIVE">Send</button><button class="btn small" data-w="powerup">Power up</button><button class="btn small" data-w="save:HIVE">To savings</button></div>' : ''}</div>
        <div class="card wbox"><h3>Hive Power</h3><p class="big">${fmt3(hp)} HP</p><p class="dim small">${deleg ? `−${fmt3(deleg)} delegated · ` : ''}${recv ? `+${fmt3(recv)} received · ` : ''}voting power ${mana.toFixed(1)}%${pdRate > 0 && pdNext ? ` · powering down ${fmt3(pdRate)} HP next ${until(pdNext)}` : ''}</p>${mine ? `<div class="row"><button class="btn small" data-w="delegate">Delegate</button><button class="btn small" data-w="${pdRate > 0 ? 'stoppd' : 'powerdown'}">${pdRate > 0 ? 'Stop power down' : 'Power down'}</button></div>` : ''}</div>
        <div class="card wbox"><h3>HBD</h3><p class="big">${fmt3(num(a.hbd_balance))}</p><p class="dim small">Hive's dollar token.</p>${mine ? '<div class="row"><button class="btn small" data-w="send:HBD">Send</button><button class="btn small" data-w="save:HBD">To savings</button></div>' : ''}</div>
        <div class="card wbox"><h3>Savings</h3><p class="big">${fmt3(num(a.savings_balance))} HIVE<br>${fmt3(num(a.savings_hbd_balance))} HBD</p><p class="dim small">HBD in savings earns interest. Withdrawals take 3 days.</p>${mine ? '<div class="row"><button class="btn small" data-w="unsave:HBD">Withdraw HBD</button><button class="btn small" data-w="unsave:HIVE">Withdraw HIVE</button></div>' : ''}</div>
      </div>
      <div class="card"><h3>History</h3>${ops.map(o => `<div class="hrow"><span>${opText(o)}</span><small class="dim">${ago(tdate(o[1].timestamp))}</small></div>`).join('') || '<p class="dim">No transactions yet.</p>'}</div>`;
    if (!mine) return;
    if ($('#hclaim')) $('#hclaim').onclick = async () => { try { await kcall('requestBroadcast', name, [['claim_reward_balance', { account: name, reward_hive: a.reward_hive_balance, reward_hbd: a.reward_hbd_balance, reward_vests: a.reward_vesting_balance }]], 'Posting'); toast('Rewards claimed'); setTimeout(() => hProfile(name, 'wallet'), 3500); } catch (e) { toast(e.message); } };
    $$('[data-w]').forEach(b => b.onclick = () => walletAction(b.dataset.w, name, a, hp));
  }
  function walletAction(w, name, a, hp) {
    const [kind, cur] = w.split(':'), done = m => { closeModal(); toast(m); setTimeout(() => hProfile(name, 'wallet'), 3500); };
    const form = (title, fields, go) => { modal(`<h3>${title}</h3>${fields}<p class="dim small">You will check and confirm this in Hive Keychain.</p><div class="row"><button class="btn go" id="wok">Continue</button><button class="btn ghost" id="wx">Cancel</button></div>`); $('#wx').onclick = closeModal; $('#wok').onclick = async () => { try { await go(); } catch (e) { toast(e.message); } }; };
    const amt = id => { const v = +$(id).value; if (!(v > 0)) throw new Error('Type an amount.'); return v.toFixed(3); };
    if (kind === 'send') form(`Send ${cur}`, `<label class="lab">To <input id="wto" type="text" placeholder="username"></label><label class="lab">Amount (${cur}) <input id="wamt" type="number" min="0.001" step="0.001"></label><label class="lab">Memo (public) <input id="wmemo" type="text" maxlength="200"></label>`,
      async () => { const to = $('#wto').value.trim().toLowerCase().replace(/^@/, ''); if (!to) throw new Error('Who should get it?'); await kcall('requestTransfer', name, to, amt('#wamt'), $('#wmemo').value, cur); done('Sent'); });
    if (kind === 'powerup') form('Power up', `<p class="dim">Turn HIVE into Hive Power: more influence for your votes and curation rewards.</p><label class="lab">Amount (HIVE) <input id="wamt" type="number" min="0.001" step="0.001" max="${num(a.balance)}"></label>`, async () => { await kcall('requestPowerUp', name, name, amt('#wamt')); done('Powered up'); });
    if (kind === 'powerdown') form('Power down', `<p class="dim">Hive Power turns back into HIVE over 13 weeks, in weekly parts.</p><label class="lab">Amount (HP, up to ${fmt3(hp)}) <input id="wamt" type="number" min="0.001" step="0.001"></label>`, async () => { await kcall('requestPowerDown', name, amt('#wamt')); done('Power down started'); });
    if (kind === 'stoppd') form('Stop power down', '<p>Your remaining Hive Power stays powered up.</p>', async () => { await kcall('requestPowerDown', name, '0.000'); done('Power down stopped'); });
    if (kind === 'delegate') form('Delegate Hive Power', `<p class="dim">Lend voting power to another account. You can take it back any time (it returns after 5 days). Set 0 to remove a delegation.</p><label class="lab">To <input id="wto" type="text"></label><label class="lab">Amount (HP) <input id="wamt" type="number" min="0" step="0.001"></label>`,
      async () => { const to = $('#wto').value.trim().toLowerCase().replace(/^@/, ''); if (!to) throw new Error('Who should get it?'); const v = +$('#wamt').value; await kcall('requestDelegation', name, to, (v || 0).toFixed(3), 'HP'); done('Delegation updated'); });
    if (kind === 'save') form(`Move ${cur} to savings`, `<label class="lab">Amount (${cur}) <input id="wamt" type="number" min="0.001" step="0.001"></label>`, async () => { await kcall('requestBroadcast', name, [['transfer_to_savings', { from: name, to: name, amount: amt('#wamt') + ' ' + cur, memo: '' }]], 'Active'); done('Moved to savings'); });
    if (kind === 'unsave') form(`Withdraw ${cur} from savings`, `<p class="dim">Arrives in your wallet after 3 days.</p><label class="lab">Amount (${cur}) <input id="wamt" type="number" min="0.001" step="0.001"></label>`, async () => { await kcall('requestBroadcast', name, [['transfer_from_savings', { from: name, request_id: Date.now() % 4e9, to: name, amount: amt('#wamt') + ' ' + cur, memo: '' }]], 'Active'); done('Withdrawal started'); });
  }

  // ---------- writing a post ----------
  async function hWrite() {
    if (needLogin()) return; const qs = new URLSearchParams(location.search), ed = qs.get('edit');
    let P = null; if (ed) { const [a, p] = ed.split('/'); P = await rpc('bridge.get_post', { author: a, permlink: p }); }
    const subs = await rpc('bridge.list_all_subscriptions', { account: user() }).catch(() => []);
    const draft = P ? { title: P.title, body: P.body, tags: (P.json_metadata.tags || []).join(' ') } : JSON.parse(localStorage.getItem('hc_hive_draft') || '{}');
    frame(`<div class="editor"><div class="ecol"><h1>${P ? 'Edit post' : 'Write a post on Hive'}</h1><div class="hivebar">⛓️ This publishes to the Hive blockchain. Posts are public and permanent; you can edit them later but not delete them.</div>
      <input id="et" type="text" maxlength="255" placeholder="Title" value="${esc(draft.title || '')}">
      <div class="tb2"><button type="button" class="btn small ghost" id="eup">📷 Upload image</button><small class="dim">or paste / drop images into the text</small></div>
      <textarea id="eb" rows="18" placeholder="Tell your story… (Markdown works)">${esc(draft.body || '')}</textarea>
      <input id="eg" type="text" placeholder="Tags (up to 8, separated by spaces)" value="${esc(draft.tags || '')}">
      ${P ? '' : `<div class="row"><label class="lab">Post in <select id="ec"><option value="">My blog</option>${subs.map(([id, title]) => `<option value="${id}">${esc(title)}</option>`).join('')}</select></label>
        <label class="lab">Rewards <select id="ep"><option value="50">50% HBD / 50% HP</option><option value="100">100% Hive Power</option><option value="0">Decline payout</option></select></label></div><p class="dim small" id="eshare"></p>`}
      <div class="row"><button class="btn go" id="epub">${P ? 'Save changes' : 'Publish to Hive'}</button><span class="dim" id="esaved"></span></div>
      <input type="file" id="eimg" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden></div>
      <div class="ecol preview"><h3>Preview</h3><div class="md" id="epv"></div></div></div>`);
    const prev = () => { $('#epv').innerHTML = `<h1>${esc($('#et').value)}</h1>` + body($('#eb').value); if (!P) localStorage.setItem('hc_hive_draft', JSON.stringify({ title: $('#et').value, body: $('#eb').value, tags: $('#eg').value })); };
    ['#et', '#eb', '#eg'].forEach(s => $(s).addEventListener('input', prev)); prev();
    if ($('#eshare')) shares().then(b => { const me = ME(); $('#eshare').innerHTML = b.length ? 'Reward split: ' + b.map(x => `${x.weight / 100}% to @${esc(x.account)}${x.account === me.inviter ? ' (invited you)' : ' (keeps Honeycomb running)'}`).join(' · ') + '. The rest is yours.' : ''; });
    const upImgs = async files => { for (const f of [...files].filter(x => /^image\//.test(x.type))) { const t = $('#eb'), mark = `![Uploading ${f.name || 'image'}…]()`; t.setRangeText(mark + '\n', t.selectionStart, t.selectionEnd, 'end'); prev();
      try { const r = await fetch('/api/image-hive', { method: 'POST', headers: { 'Content-Type': f.type, 'X-Hive-User': user() }, body: f }); const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Upload failed'); t.value = t.value.replace(mark, `![${(f.name || 'image').replace(/\.\w+$/, '').replace(/[[\]]/g, '')}](${j.url})`); } catch (e) { t.value = t.value.replace(mark + '\n', ''); toast(e.message); } prev(); } };
    $('#eup').onclick = () => $('#eimg').click(); $('#eimg').onchange = e => { upImgs(e.target.files); e.target.value = ''; };
    $('#eb').addEventListener('paste', e => { const fs = [...(e.clipboardData || {}).files || []]; if (fs.length) { e.preventDefault(); upImgs(fs); } });
    $('#eb').addEventListener('drop', e => { if (e.dataTransfer.files.length) { e.preventDefault(); upImgs(e.dataTransfer.files); } });
    $('#epub').onclick = async () => {
      const title = $('#et').value.trim(), text = $('#eb').value.trim(), tags = [...new Set($('#eg').value.toLowerCase().split(/[\s,]+/).map(t => t.replace(/^#/, '')).filter(t => /^[a-z0-9][a-z0-9-]{0,23}$/.test(t)))].slice(0, 8);
      if (title.length < 3) return toast('Give your post a title.'); if (text.length < 2) return toast('Write something first.'); if (!tags.length && !P) return toast('Add at least one tag.');
      const comm = P ? P.category : $('#ec').value, parent = P ? P.parent_permlink : comm || tags[0];
      const images = (text.match(/https:\/\/[^\s)"']+\.(?:png|jpe?g|gif|webp)/gi) || []).slice(0, 4);
      const meta = JSON.stringify({ tags: comm && !P ? [comm, ...tags].slice(0, 9) : tags.length ? tags : (P.json_metadata.tags || []), app: 'honeycomb/1.0', format: 'markdown', image: images });
      const permlink = P ? P.permlink : (title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 200) || 'post') + '-' + Date.now().toString(36);
      let opts = '';
      if (!P) opts = await optsFor(permlink, $('#ep').value);
      try { $('#epub').disabled = true; await kcall('requestPost', user(), title, text, parent, '', meta, permlink, opts);
        if (!P) localStorage.removeItem('hc_hive_draft'); toast(P ? 'Saved on Hive' : 'Published to Hive!'); setTimeout(() => go(`/hive/@${user()}/${permlink}`), 3500);
      } catch (e) { toast(e.message); $('#epub').disabled = false; }
    };
  }

  // ---------- communities, notifications, witnesses, proposals, bookmarks ----------
  async function hCommunities() {
    frame(`<h1 class="ftitle">Hive communities</h1><input id="cq" type="search" placeholder="Search communities" class="wide"><div id="cl"><p class="dim pad">Loading…</p></div>`);
    const draw = async q => { const list = await rpc('bridge.list_communities', { limit: 60, query: q || null, sort: 'rank', observer: user() || undefined });
      $('#cl').innerHTML = list.map(c => `<div class="card crow"><img class="av" src="https://images.hive.blog/u/${c.name}/avatar/small" alt=""><div><a href="/hive/c/${c.name}" data-nav><b>${esc(c.title)}</b></a><p class="dim small">${esc((c.about || '').slice(0, 140))}</p><small class="dim">${c.subscribers} members · ${c.num_authors} authors · ${c.num_pending} posts pending payout</small></div></div>`).join(''); };
    let t; $('#cq').oninput = e => { clearTimeout(t); t = setTimeout(() => draw(e.target.value.trim()), 350); }; await draw('');
  }
  async function hNotes() {
    if (needLogin()) return; frame('<h1 class="ftitle">Notifications</h1><div id="nl"><p class="dim pad">Loading…</p></div>');
    const list = await rpc('bridge.account_notifications', { account: user(), limit: 60 });
    const lastRead = (await rpc('bridge.unread_notifications', { account: user() }).catch(() => ({}))).lastread || '';
    $('#nl').innerHTML = `${list.length ? '<div class="row"><button class="btn small ghost" id="nmark">Mark all as read</button></div>' : ''}<div class="card">${list.map(n => `<div class="hrow"><a href="/hive/${esc(n.url)}" data-nav>${esc(n.msg)}</a><small class="dim">${ago(tdate(n.date))}</small></div>`).join('') || '<p class="dim">Nothing yet.</p>'}</div>`;
    if ($('#nmark')) $('#nmark').onclick = async () => { try { await kcall('requestCustomJson', user(), 'notify', 'Posting', JSON.stringify(['setLastRead', { date: new Date().toISOString().slice(0, 19) }]), 'Mark notifications read'); unreadN = 0; unreadAt = Date.now(); unread(); toast('All caught up'); } catch (e) { toast(e.message); } };
    void lastRead;
  }
  async function hWitnesses() {
    frame('<h1 class="ftitle">Hive witnesses</h1><p class="dim">Witnesses run the Hive blockchain. You can vote for up to 30.</p><div id="wl"><p class="dim pad">Loading…</p></div>');
    const [ws, acc] = await Promise.all([rpc('condenser_api.get_witnesses_by_vote', ['', 100]), user() ? rpc('condenser_api.get_accounts', [[user()]]) : []]);
    const mine = new Set((acc[0] && acc[0].witness_votes) || []);
    $('#wl').innerHTML = `<div class="card">${ws.map((w, i) => `<div class="hrow"><span><b>${i + 1}.</b> <img class="av sm" src="https://images.hive.blog/u/${w.owner}/avatar/small" alt=""> <a href="/hive/@${w.owner}" data-nav>@${w.owner}</a> <small class="dim">${w.running_version}${i < 20 ? ' · top 20' : ''}</small></span>${user() ? `<button class="btn small ${mine.has(w.owner) ? 'ghost' : ''}" data-wv="${w.owner}" data-on="${mine.has(w.owner) ? 1 : 0}">${mine.has(w.owner) ? 'Voted ✓' : 'Vote'}</button>` : ''}</div>`).join('')}</div>`;
    $$('[data-wv]').forEach(b => b.onclick = async () => { const on = b.dataset.on !== '1'; try { await kcall('requestWitnessVote', user(), b.dataset.wv, on); b.dataset.on = on ? 1 : 0; b.textContent = on ? 'Voted ✓' : 'Vote'; b.classList.toggle('ghost', on); } catch (e) { toast(e.message); } });
  }
  async function hProposals() {
    frame('<h1 class="ftitle">Hive proposals</h1><p class="dim">The Decentralized Hive Fund pays proposals that get enough stake-weighted votes.</p><div id="pl"><p class="dim pad">Loading…</p></div>');
    const r = await rpc('database_api.list_proposals', { start: [-1], limit: 60, order: 'by_total_votes', order_direction: 'descending', status: 'votable' });
    $('#pl').innerHTML = r.proposals.map(p => { const pay = +p.daily_pay.amount / 10 ** p.daily_pay.precision; return `<div class="card prop"><div><a href="/hive/@${p.creator}/${p.permlink}" data-nav><b>#${p.id} ${esc(p.subject)}</b></a><p class="dim small">by @${p.creator} · ${pay.toLocaleString()} HBD/day · ends ${new Date(tdate(p.end_date)).toLocaleDateString()}</p></div>${user() ? `<button class="btn small" data-pv="${p.id}">Support</button>` : ''}</div>`; }).join('');
    $$('[data-pv]').forEach(b => b.onclick = async () => { try { await kcall('requestUpdateProposalVote', user(), JSON.stringify([+b.dataset.pv]), true, '[]'); b.textContent = 'Supported ✓'; b.classList.add('ghost'); } catch (e) { toast(e.message); } });
  }
  // Search on Hive: people (by name), communities and tags. Full-text search needs a paid Hive search service, so we look up names, communities and tags.
  async function hSearch() {
    const q = (new URLSearchParams(location.search).get('q') || '').trim().toLowerCase().replace(/^[@#]/, ''); if ($('#sq')) $('#sq').value = q;
    frame(`<h1 class="ftitle">Search Hive: “${esc(q)}”</h1><div id="sr"><p class="dim pad">Searching…</p></div>`);
    const tag = q.replace(/[^a-z0-9-]/g, '');
    const [people, comms, posts] = await Promise.all([
      rpc('condenser_api.lookup_accounts', [q.replace(/[^a-z0-9.-]/g, ''), 8]).catch(() => []),
      rpc('bridge.list_communities', { limit: 8, query: q }).catch(() => []),
      tag ? rpc('bridge.get_ranked_posts', { sort: 'trending', tag, limit: 10, observer: user() || undefined }).catch(() => []) : []]);
    const ppl = people.filter(n => n.startsWith(q.replace(/[^a-z0-9.-]/g, '')));
    $('#sr').innerHTML = `${ppl.length ? `<div class="card"><h3>People</h3>${ppl.map(n => `<div class="hrow"><span><img class="av sm" src="https://images.hive.blog/u/${n}/avatar/small" alt=""> <a href="/hive/@${n}" data-nav>@${n}</a></span></div>`).join('')}</div>` : ''}
      ${comms.length ? `<div class="card"><h3>Communities</h3>${comms.map(c => `<div class="hrow"><a href="/hive/c/${c.name}" data-nav>${esc(c.title)}</a><small class="dim">${c.subscribers} members</small></div>`).join('')}</div>` : ''}
      ${posts.length ? `<h3>Trending in #${esc(tag)}</h3>${posts.map(card).join('')}<a class="btn ghost" href="/hive/trending/${tag}" data-nav>More in #${esc(tag)}</a>` : ''}` || '<div class="card empty">Nothing found on Hive. Try a username, a community or a tag.</div>';
    bind($('#sr'), posts);
  }
  // ---------- invites ----------
  async function hJoin(code) {
    const inv = await fetch('/api/hive/invite/' + encodeURIComponent(code)).then(r => r.json()).catch(() => ({}));
    const I = INF();
    if (user()) { frame(`<div class="card empty">You are already a member as @${esc(user())}. <a href="/hive" data-nav>Go to Honeycomb</a></div>`); return; }
    frame(inv.valid ? `<div class="card joincard"><img class="av big" src="https://images.hive.blog/u/${esc(inv.inviter)}/avatar" alt=""><h1>@${esc(inv.inviter)} invited you to Honeycomb</h1>
      <p>Honeycomb is an invite-only community on the Hive blockchain. Write, vote and earn real HIVE and HBD for your posts.</p>
      <ol><li>Have a Hive account? Log in below with Hive Keychain.</li><li>No account yet? <a href="https://ecency.com/signup?referral=${esc(inv.inviter)}" target="_blank" rel="noopener">Create a free Hive account</a>, add it to <a href="https://hive-keychain.com" target="_blank" rel="noopener">Hive Keychain</a>, then come back to this link.</li></ol>
      <p class="dim small">As a thank-you, ${I.hiveReferralPct || 10}% of the author rewards of what you post on Honeycomb go to @${esc(inv.inviter)}.</p>
      <button class="btn go" id="jl">Join with Hive Keychain</button></div>` : `<div class="card empty">This invite link was already used or is not valid. Ask the person who sent it for a new one.</div>`);
    if ($('#jl')) $('#jl').onclick = () => login(code);
  }
  async function hInvites() {
    if (needLogin()) return; frame('<h1 class="ftitle">Invite friends</h1><div id="il"><p class="dim pad">Loading…</p></div>');
    const draw = async () => { const j = await hapi('invites'), base = location.origin + '/hive/join/';
      $('#il').innerHTML = `<div class="card"><p>Honeycomb is invite-only. Each link lets one person join. <b>You get ${j.refPct}% of the author rewards of everything they post on Honeycomb, forever.</b></p><button class="btn go" id="inew">Create invite link</button></div>
        <div class="card"><h3>Your unused links</h3>${j.codes.map(c => `<div class="hrow"><input class="wide" readonly value="${base + c.code}"><span class="row"><button class="btn small" data-cp="${base + c.code}">Copy</button><button class="btn small ghost" data-del="${c.code}">Delete</button></span></div>`).join('') || '<p class="dim">No links yet.</p>'}</div>
        <div class="card"><h3>People you invited (${j.invited.length})</h3>${j.invited.map(x => `<div class="hrow"><a href="/hive/@${x.user}" data-nav>@${x.user}</a><small class="dim">joined ${ago(x.joined)}</small></div>`).join('') || '<p class="dim">Nobody yet. Share a link!</p>'}
        <p class="dim small" id="iearn"></p></div>`;
      $('#inew').onclick = async () => { try { const r = await hapi('invites', { body: {} }); const l = base + r.code; try { await navigator.clipboard.writeText(l); toast('Invite link copied'); } catch (_) { toast('Invite link created'); } draw(); } catch (e) { toast(e.message); } };
      $$('[data-cp]').forEach(b => b.onclick = async () => { try { if (navigator.share) await navigator.share({ title: 'Join me on Honeycomb', url: b.dataset.cp }); else { await navigator.clipboard.writeText(b.dataset.cp); toast('Copied'); } } catch (_) {} });
      $$('[data-del]').forEach(b => b.onclick = async () => { try { await hapi('invites/' + b.dataset.del, { method: 'DELETE' }); draw(); } catch (e) { toast(e.message); } });
      if (j.invited.length) { // referral rewards received so far (Hive's comment_benefactor_reward)
        const set = new Set(j.invited.map(x => x.user)); const hist = await rpc('condenser_api.get_account_history', [user(), -1, 500, '0', '9223372036854775808']).catch(() => []);
        let hbd = 0, hive = 0, vests = 0; hist.forEach(([, h]) => { const d = h.op[1]; if (h.op[0] === 'comment_benefactor_reward' && set.has(d.author)) { hbd += num(d.hbd_payout); hive += num(d.hive_payout); vests += num(d.vesting_payout); } });
        const hp = await vestsToHp(vests); if ($('#iearn')) $('#iearn').textContent = `Earned from your invites so far: ${fmt3(hbd)} HBD · ${fmt3(hive)} HIVE · ${fmt3(hp)} HP`; }
    };
    await draw();
  }
  async function hBookmarks() {
    frame('<h1 class="ftitle">Saved posts</h1><div id="bl"><p class="dim pad">Loading…</p></div>');
    const marks = JSON.parse(localStorage.getItem('hc_hive_marks') || '[]').slice(0, 30);
    const list = (await Promise.all(marks.map(k => { const [a, p] = k.split('/'); return rpc('bridge.get_post', { author: a, permlink: p, observer: user() || undefined }).catch(() => null); }))).filter(Boolean);
    $('#bl').innerHTML = list.map(card).join('') || '<div class="card empty">Nothing saved yet. Press 🔖 Save on any post.</div>'; bind($('#bl'), list);
  }

  // ---------- router for /hive/... ----------
  function hRoute() {
    const p = decodeURIComponent(location.pathname); let m; hHeader();
    const page = p === '/' || p === '/hive' || p === '/hive/' ? () => hFeed('trending') :
      (m = p.match(/^\/hive\/(trending|hot|created|payout|promoted)(?:\/([a-z0-9-]+))?$/)) ? () => hFeed(m[1], m[2] || '') :
      p === '/hive/feed' ? () => user() ? hFeed('feed') : login() :
      (m = p.match(/^\/hive\/c\/(hive-\d+)(?:\/(trending|hot|created|payout))?$/)) ? () => hFeed(m[2] || 'trending', '', m[1]) :
      (m = p.match(/^\/hive\/@([a-z0-9.-]+)\/(posts|comments|replies|payout|wallet)$/)) ? () => hProfile(m[1], m[2]) :
      (m = p.match(/^\/hive\/@([a-z0-9.-]+)\/([\w-]+)$/)) ? () => hPost(m[1], m[2]) :
      (m = p.match(/^\/hive\/[\w-]+\/@([a-z0-9.-]+)\/([\w-]+)$/)) ? () => hPost(m[1], m[2]) : // hive.blog style /category/@author/permlink links
      (m = p.match(/^\/hive\/@([a-z0-9.-]+)$/)) ? () => hProfile(m[1]) :
      (m = p.match(/^\/hive\/join\/([\w-]{6,40})$/)) ? () => hJoin(m[1]) :
      ({ '/hive/write': hWrite, '/hive/communities': hCommunities, '/hive/notifications': hNotes, '/hive/witnesses': hWitnesses, '/hive/proposals': hProposals, '/hive/bookmarks': hBookmarks, '/hive/search': hSearch, '/hive/invites': hInvites })[p] || (() => { throw new Error('Page not found.'); });
    return Promise.resolve().then(page).catch(e => { $('#view').innerHTML = `<div class="card empty">${esc(e.message)}</div>`; });
  }
  H.route = hRoute;
})();
