// Honeycomb front end: feeds, post pages with threaded comments, editor, profiles, wallet, communities.
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
let token = localStorage.getItem('hc_token') || '', me = null, INFO = { payoutDays: 7 };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '$' + (+n || 0).toFixed(2);
const amt = n => (+n || 0).toFixed(3);
function ago(t) { const s = (Date.now() - t) / 1000; if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + 'm ago'; if (s < 86400) return Math.floor(s / 3600) + 'h ago'; if (s < 30 * 86400) return Math.floor(s / 86400) + 'd ago'; return new Date(t).toLocaleDateString(); }
function until(t) { const s = (t - Date.now()) / 1000; if (s <= 0) return 'now'; if (s < 3600) return 'in ' + Math.ceil(s / 60) + ' minutes'; if (s < 86400) return 'in ' + Math.round(s / 3600) + ' hours'; return 'in ' + Math.round(s / 86400) + ' days'; }
const av = (name, hue, avatar, cls = '') => avatar ? `<img class="av ${cls}" src="${esc(avatar)}" alt="" loading="lazy">` : `<span class="av ${cls}" style="--h:${hue ?? 40}">${esc((name || '?')[0].toUpperCase())}</span>`;
const userLink = (n, r) => `<a class="ulink" href="/@${n}" data-nav>@${esc(n)}</a>${r !== undefined ? ` <span class="rep" title="Reputation">${r}</span>` : ''}`;
const postUrl = p => `/@${p.author}/${p.permlink}`;
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('on'), 3200); }
async function api(path, opts = {}) {
  const r = await fetch('/api/' + path, { method: opts.method || (opts.body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), 'X-Hive-Token': localStorage.getItem('hc_hive_tok') || '' }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const j = await r.json().catch(() => ({})); if (r.status === 401 && token && !/login|register/.test(path)) { token = ''; localStorage.removeItem('hc_token'); me = null; header(); }
  if (!r.ok) { const e = new Error(j.error || 'Something went wrong'); e.status = r.status; throw e; } return j;
}
function modal(html) { $('#mcard').innerHTML = html; $('#modal').hidden = false; $('#mcard').querySelector('input,textarea,select,button')?.focus(); }
const closeModal = () => { $('#modal').hidden = true; };
$('#modal').onclick = e => { if (e.target.id === 'modal') closeModal(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeModal(); $('.pop')?.remove(); } });
const need = () => { if (!me) { login(); return true; } return false; };

// ---------- voting ----------
function voteBar(p) {
  const tip = p.paid ? `Paid ${money(p.paid.total)} · author ${money(p.paid.author)} · curators ${money(p.paid.curators)}` : `Pending payout ${money(p.payout)} · pays out ${until(p.payoutAt)}`;
  return `<div class="vbar" data-pid="${p.id}"><button class="vote up ${p.myVote > 0 ? 'on' : ''}" data-up="${p.id}" aria-label="Upvote" ${p.paid ? 'disabled' : ''}><svg viewBox="0 0 20 20"><path d="M10 3l7 9h-4v5H7v-5H3z"/></svg></button>
    <button class="vote down ${p.myVote < 0 ? 'on' : ''}" data-down="${p.id}" aria-label="Downvote" ${p.paid ? 'disabled' : ''}><svg viewBox="0 0 20 20"><path d="M10 17l-7-9h4V3h6v5h4z"/></svg></button>
    <button class="payout ${p.payout > 0 ? 'has' : ''} ${p.paid ? 'paid' : ''}" data-pay="${p.id}" title="${tip}">${money(p.paid ? p.paid.total : p.payout)}</button>
    <span class="vcount" title="${p.votes} votes">${p.votes} vote${p.votes === 1 ? '' : 's'}</span></div>`;
}
function bindVotes(scope, list, onChange) {
  const find = id => list.find(x => x.id === id);
  scope.querySelectorAll('[data-up],[data-down]').forEach(b => b.onclick = e => {
    e.preventDefault(); e.stopPropagation(); if (need()) return; const p = find(b.dataset.up || b.dataset.down), down = !!b.dataset.down;
    if ((down ? p.myVote < 0 : p.myVote > 0)) return castVote(p, 0, onChange); // click again = remove vote
    $('.pop')?.remove(); const r = b.getBoundingClientRect(), saved = +localStorage.getItem('hc_w') || 100;
    document.body.insertAdjacentHTML('beforeend', `<div class="pop" style="left:${Math.min(r.left + scrollX, innerWidth - 300)}px;top:${r.bottom + scrollY + 6}px"><div class="row"><b id="wv">${down ? '−' : ''}${saved}%</b><small id="wval">≈ ${money(me.voteValue * saved / 100)}</small></div>
      <input type="range" id="wr" min="1" max="100" value="${saved}" aria-label="Vote weight"><div class="row"><button class="btn small ${down ? 'red' : 'go'}" id="wgo">${down ? 'Downvote' : 'Upvote'}</button><button class="btn small ghost" id="wx">Cancel</button></div>
      <small class="dim">Voting power ${down ? me.dmana : me.mana}% · a 100% vote uses 2% of it</small></div>`);
    $('#wr').oninput = e2 => { $('#wv').textContent = (down ? '−' : '') + e2.target.value + '%'; $('#wval').textContent = '≈ ' + money(me.voteValue * e2.target.value / 100); };
    $('#wx').onclick = () => $('.pop').remove();
    $('#wgo').onclick = () => { const w = +$('#wr').value; localStorage.setItem('hc_w', w); $('.pop').remove(); castVote(p, down ? -w : w, onChange); };
  });
  scope.querySelectorAll('[data-pay]').forEach(b => b.onclick = e => { e.preventDefault(); e.stopPropagation(); const p = find(b.dataset.pay); payoutInfo(p); });
}
async function castVote(p, w, onChange) {
  try { const j = await api(`post/${p.id}/vote`, { body: { weight: w } }); Object.assign(p, j.post); me = j.me; header(); (onChange || (() => {}))(p);
    const bar = document.querySelector(`.vbar[data-pid="${p.id}"]`); if (bar) { bar.outerHTML = voteBar(p); bindVotes(document.querySelector(`[data-card="${p.id}"]`) || document, [p], onChange); }
    toast(w > 0 ? `Upvoted ${w}%` : w < 0 ? `Downvoted ${-w}%` : 'Vote removed'); } catch (e) { toast(e.message); }
}
async function payoutInfo(p) {
  let full = p; if (!p.voters) try { full = (await api('post/' + p.id)).post; } catch (_) {}
  modal(`<h3>${p.paid ? 'Paid out' : 'Pending payout'}: ${money(p.paid ? p.paid.total : p.payout)}</h3>
    ${p.paid ? `<p>Author got ${money(p.paid.author)} · curators got ${money(p.paid.curators)}</p>` : `<p>Votes can change this until the payout ${until(p.payoutAt)}. Then it's split 50/50 between the author and the voters (curators).${p.payoutType === '100' ? ' The author takes 100% Honey Power.' : p.payoutType === 'decline' ? ' The author declined the payout.' : ' The author gets half in Honey Power and half in Honey Dollars.'}</p>`}
    <h4>Voters</h4><div class="voters">${(full.voters || []).map(v => `<div class="row between"><span>${userLink(v.voter)}</span><span class="${v.pct < 0 ? 'neg' : ''}">${v.pct}% · ${money(v.value)}</span></div>`).join('') || '<p class="dim">No votes yet.</p>'}</div>
    <div class="row" style="margin-top:12px"><button class="btn ghost" onclick="closeModal()">Close</button></div>`);
}

// ---------- feeds ----------
function card(p) {
  return `<article class="card post" data-card="${p.id}">
    <div class="meta">${av(p.author, p.authorHue, p.authorAvatar, 'sm')}${userLink(p.author, p.authorRep)}${p.community ? ` in <a href="/c/${p.community}" data-nav>${esc(p.communityTitle)}</a>` : ` in <a href="/trending/${p.tags[0]}" data-nav>#${esc(p.tags[0])}</a>`} · <time title="${new Date(p.created).toLocaleString()}">${ago(p.created)}</time>${p.pinned ? ' · <span class="pin">📌 Pinned</span>' : ''}${p.promoted ? ` · <span class="pin">📣 Promoted ${money(p.promoted)}</span>` : ''}${p.rebloggedBy ? ` · <span class="dim">🔁 reblogged by @${esc(p.rebloggedBy)}</span>` : ''}</div>
    <a class="body" href="${postUrl(p)}" data-nav>${p.image ? `<img class="thumb" src="${esc(p.image)}" alt="" loading="lazy">` : ''}<div><h2>${esc(p.title)}</h2><p>${esc(p.excerpt)}</p></div></a>
    <div class="foot">${voteBar(p)}<a class="dim" href="${postUrl(p)}#comments" data-nav>💬 ${p.replies}</a>${p.reblogs ? `<span class="dim">🔁 ${p.reblogs}</span>` : ''}</div></article>`;
}
async function feed(kind = 'trending', tag = '', community = null) {
  const sorts = [['trending', 'Trending'], ['hot', 'Hot'], ['created', 'New'], ['payout', 'Payouts'], ['promoted', 'Promoted']]; if (me && !tag && !community) sorts.push(['feed', 'My feed']);
  const base = community ? `/c/${community}` : '';
  let header2 = ''; let C = null;
  if (community) { C = (await api('community/' + community)).community;
    header2 = `<div class="chead" style="--h:${C.hue}"><div><h1>${esc(C.title)}</h1><p>${esc(C.about)}</p><small>${C.subs} subscribers · ${money(C.pending)} pending rewards · ${C.authors} active posters · owner ${userLink(C.owner)}</small></div>
      <div class="col"><button class="btn ${C.subscribed ? 'ghost' : 'go'}" id="csub">${C.subscribed ? 'Joined ✓' : 'Join'}</button><a class="btn" href="/write?community=${C.id}" data-nav>New post</a>${C.mod ? '<button class="btn ghost small" id="cset">Settings</button>' : ''}</div></div>`; }
  $('#view').innerHTML = `<div class="layout"><aside class="left">${leftNav()}</aside><section>${header2}${tag ? `<h1 class="ftitle">#${esc(tag)}</h1>` : ''}
    <div class="sorts">${sorts.map(([k, l]) => `<a href="${k === 'feed' ? '/feed' : `${base}/${k}${tag ? '/' + tag : ''}`}" data-nav class="${k === kind ? 'on' : ''}">${l}</a>`).join('')}</div><div id="list"><p class="dim pad">Loading…</p></div><button class="btn ghost more" id="more" hidden>Load more</button></section>
    <aside class="right">${C ? `<div class="card side"><h3>Rules</h3>${C.rules ? `<ol>${C.rules.split('\n').filter(Boolean).map(r => `<li>${esc(r)}</li>`).join('')}</ol>` : '<p class="dim">No rules yet.</p>'}<h3>Moderators</h3><p>${C.mods.map(m => userLink(m)).join(', ')}</p></div>` : rewardsBox()}<div class="card side" id="ttags"><h3>Trending tags</h3><p class="dim">…</p></div></aside></div>`;
  if (C) { $('#csub').onclick = async () => { if (need()) return; const j = await api(`community/${C.id}/subscribe`, { body: {} }); toast(j.subscribed ? 'Joined!' : 'Left the community'); refreshMe(); feed(kind, tag, community); };
    if ($('#cset')) $('#cset').onclick = () => communitySettings(C); }
  api('tags').then(({ tags }) => { const el = $('#ttags'); if (el) el.innerHTML = `<h3>Trending tags</h3><div class="tags">${tags.slice(0, 16).map(t => `<a href="/trending/${t.tag}" data-nav>#${esc(t.tag)}</a>`).join('')}</div>`; }).catch(() => {});
  let off = 0, all = [];
  const load = async () => {
    const q = new URLSearchParams({ offset: off }); if (tag) q.set('tag', tag); if (community) q.set('community', community);
    let r; try { r = await api(`feed/${kind}?${q}`); } catch (e) { $('#list').innerHTML = `<p class="dim pad">${esc(e.message)}</p>`; return; }
    all = all.concat(r.posts); off += r.posts.length;
    const html = r.posts.map(card).join(''); if (off === r.posts.length) $('#list').innerHTML = html || `<div class="card empty">${kind === 'feed' ? 'Follow some authors and their posts show up here.' : 'No posts here yet. <a href="/write" data-nav>Write the first one</a>.'}</div>`; else $('#list').insertAdjacentHTML('beforeend', html);
    bindVotes($('#list'), all, null); bindMod(all, C); $('#more').hidden = !r.more;
  };
  $('#more').onclick = load; load();
}
function bindMod(list, C) {
  if (!C || !C.mod) return;
  list.forEach(p => { const c = document.querySelector(`[data-card="${p.id}"] .foot`); if (!c || c.querySelector('.modt')) return;
    c.insertAdjacentHTML('beforeend', `<span class="modt"><button class="linkish" data-pin="${p.id}">${p.pinned ? 'Unpin' : 'Pin'}</button> · <button class="linkish" data-mute="${p.id}">${p.muted ? 'Unmute' : 'Mute'}</button></span>`); });
  $$('[data-pin]').forEach(b => b.onclick = async () => { await api(`community/${C.id}/pin`, { body: { post: b.dataset.pin } }); route(); });
  $$('[data-mute]').forEach(b => b.onclick = async () => { await api(`community/${C.id}/mutepost`, { body: { post: b.dataset.mute } }); route(); });
}
function communitySettings(C) {
  modal(`<h3>Community settings</h3><label>About</label><textarea id="ca" rows="3" maxlength="300">${esc(C.about)}</textarea><label>Rules <small>one per line</small></label><textarea id="cr" rows="5" maxlength="2000">${esc(C.rules)}</textarea>
    ${C.owner === me.name ? '<label>Add or remove a moderator</label><div class="row"><input id="cm" placeholder="account name"><button class="btn small" id="cmb">Toggle mod</button></div>' : ''}
    <label>Mute or unmute an account in this community</label><div class="row"><input id="cu" placeholder="account name"><button class="btn small" id="cub">Toggle mute</button></div>
    <div class="row" style="margin-top:14px"><button class="btn go" id="cs">Save</button><button class="btn ghost" onclick="closeModal()">Close</button></div>`);
  $('#cs').onclick = async () => { await api(`community/${C.id}/settings`, { body: { about: $('#ca').value, rules: $('#cr').value } }); closeModal(); toast('Saved'); route(); };
  if ($('#cmb')) $('#cmb').onclick = async () => { try { const j = await api(`community/${C.id}/mod`, { body: { user: $('#cm').value } }); toast('Moderators: ' + j.mods.join(', ')); } catch (e) { toast(e.message); } };
  $('#cub').onclick = async () => { try { const j = await api(`community/${C.id}/mute`, { body: { user: $('#cu').value } }); toast(j.muted ? 'Muted in this community' : 'Unmuted'); } catch (e) { toast(e.message); } };
}
const leftNav = () => `<div class="card side"><a href="/trending" data-nav>🔥 All posts</a>${me ? '<a href="/feed" data-nav>🏠 My feed</a>' : ''}<a href="/discover" data-nav>🧭 Discover</a><a href="/waves" data-nav>🌊 Waves</a><a href="/communities" data-nav>🐝 Explore communities</a>${me ? `<a href="/@${me.name}/wallet" data-nav>👛 Wallet</a><a href="/bookmarks" data-nav>🔖 Bookmarks</a><a href="/drafts" data-nav>📝 Drafts</a>` : ''}
  ${me && me.subs.length ? `<h4>My communities</h4>${me.subs.map(c => `<a href="/c/${c.id}" data-nav><span class="dot" style="--h:${c.hue}"></span>${esc(c.title)}</a>`).join('')}` : ''}</div>`;
const rewardsBox = () => `<div class="card side"><h3>How rewards work</h3><p>Upvote posts you love. For ${INFO.payoutDays} days, votes add to a post's payout. Then half goes to the author and half to the people who voted. Bigger Honey Power means stronger votes.</p>${me ? `<p class="dim">Your vote is worth about <b>${money(me.voteValue)}</b> now · voting power ${me.mana}%</p>` : '<a class="btn go" href="/login" data-nav>Join Honeycomb</a>'}</div>`;

// ---------- post page ----------
async function postPage(author, permlink) {
  $('#view').innerHTML = '<p class="dim pad">Loading…</p>';
  let d; try { d = await api('post/' + permlink); } catch (e) { $('#view').innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
  const P = d.post, A = d.author, flat = []; const walk = n => { flat.push(n); n.children.forEach(walk); }; walk(P);
  const isComment = !!P.parent;
  $('#view').innerHTML = `<article class="article">${isComment ? `<div class="card note">You are viewing one comment of <a href="/@${P.rootAuthor}/${P.rootPermlink}" data-nav>${esc(P.rootTitle)}</a>. <a href="/@${P.rootAuthor}/${P.rootPermlink}" data-nav>See the full post</a></div>` : ''}
    ${isComment ? '' : `<h1>${esc(P.title)}</h1>`}<div class="meta">${av(A.name, A.hue, A.avatar)}<div>${userLink(A.name, A.rep)}${d.community ? ` in <a href="/c/${d.community.id}" data-nav>${esc(d.community.title)}</a>` : ''}<br><small class="dim">${ago(P.created)}${P.edited ? ' · edited' : ''}</small></div>
      ${me && me.name !== A.name ? `<button class="btn small ${A.iFollow ? 'ghost' : 'go'}" id="fol">${A.iFollow ? 'Following' : 'Follow'}</button>` : ''}</div>
    <div class="md">${md(P.body)}</div>
    ${isComment ? '' : `<div class="tags">${P.tags.map(t => `<a href="/trending/${t}" data-nav>#${esc(t)}</a>`).join('')}</div>`}${P.beneficiaries.length ? `<p class="dim bens">Beneficiaries: ${P.beneficiaries.map(b => `${userLink(b.account)} ${b.pct}%`).join(', ')}</p>` : ''}
    <div class="pfoot" data-card="${P.id}">${voteBar(P)}<div class="row">${!isComment && me && me.name !== P.author ? `<button class="btn small ghost" id="rb">${P.reblogged ? '🔁 Reblogged' : '🔁 Reblog'}</button>` : ''}<button class="btn small ghost" id="share">Share</button>${!isComment && me ? '<button class="btn small ghost" id="promo">📣 Promote</button>' : ''}
      ${me && me.name === P.author ? `<button class="btn small ghost" id="edit">Edit</button>${!P.votes && !P.replies ? '<button class="btn small ghost" id="del">Delete</button>' : ''}` : ''}${d.community && d.community.mod && !isComment ? `<button class="btn small ghost" id="mpin">${P.pinned ? 'Unpin' : 'Pin'}</button><button class="btn small ghost" id="mmute">${P.muted ? 'Unmute' : 'Mute post'}</button>` : ''}</div></div>
    <div class="authorbox card">${av(A.name, A.hue, A.avatar)}<div><b>${esc(A.display)}</b> ${userLink(A.name, A.rep)}<p>${esc(A.about || '')}</p><small class="dim">${A.followers} followers · ${A.posts} posts</small></div></div>
    <section id="comments"><div class="row between"><h2>${P.replies} comment${P.replies === 1 ? '' : 's'}</h2><select id="csort" aria-label="Sort comments"><option value="votes">Most rewarded</option><option value="new">Newest</option><option value="old">Oldest</option></select></div>
      ${me ? replyBox(P.id) : '<p><a href="/login" data-nav>Log in</a> to comment and earn rewards for good comments.</p>'}<div id="tree"></div></section></article>`;
  const drawTree = () => { const s = $('#csort').value, sortFn = s === 'new' ? (a, b) => b.created - a.created : s === 'old' ? (a, b) => a.created - b.created : (a, b) => b.payout - a.payout || a.created - b.created;
    const sortRec = n => { n.children.sort(sortFn); n.children.forEach(sortRec); }; sortRec(P);
    $('#tree').innerHTML = P.children.map(commentHtml).join(''); bindVotes($('#tree'), flat, null); bindReplies(); };
  const bindReplies = () => {
    $$('[data-reply]').forEach(b => b.onclick = () => { if (need()) return; const box = document.getElementById('rb-' + b.dataset.reply); if (box.innerHTML) { box.innerHTML = ''; return; } box.innerHTML = replyBox(b.dataset.reply); hookReply(b.dataset.reply); });
    $$('[data-cedit]').forEach(b => b.onclick = () => { const c = flat.find(x => x.id === b.dataset.cedit), box = document.getElementById('rb-' + c.id); box.innerHTML = replyBox(c.id, c.body, true); hookReply(c.id, true); });
    $$('[data-collapse]').forEach(b => b.onclick = () => { const el = b.closest('.cmt'); el.classList.toggle('closed'); b.textContent = el.classList.contains('closed') ? '[+]' : '[–]'; });
  };
  const hookReply = (pid, editing) => {
    const f = document.getElementById('rf-' + pid); f.querySelector('textarea').focus();
    f.querySelector('[data-prev]').onclick = () => { const pv = f.querySelector('.prev'); pv.hidden = !pv.hidden; pv.innerHTML = md(f.querySelector('textarea').value); };
    f.onsubmit = async e => { e.preventDefault(); const text = f.querySelector('textarea').value.trim(); if (!text) return;
      try { if (editing) await api('post/' + pid, { method: 'PATCH', body: { body: text } }); else await api('post', { body: { parent: pid, body: text } }); toast(editing ? 'Saved' : 'Comment posted'); postPage(author, permlink); } catch (er) { toast(er.message); } };
    const cx = f.querySelector('[data-cancel]'); if (cx) cx.onclick = () => { f.parentElement.innerHTML = ''; };
  };
  if (me) hookReply(P.id);
  $('#csort').onchange = drawTree; drawTree(); bindVotes($('.pfoot'), [P], null);
  if ($('#fol')) $('#fol').onclick = async () => { const j = await api(`user/${A.name}/follow`, { body: {} }); $('#fol').textContent = j.on ? 'Following' : 'Follow'; $('#fol').classList.toggle('go', !j.on); $('#fol').classList.toggle('ghost', j.on); };
  if ($('#rb')) $('#rb').onclick = async () => { if (!P.reblogged && !confirm('Reblog this post to your blog? Your followers will see it.')) return; const j = await api(`post/${P.id}/reblog`, { body: {} }); P.reblogged = j.reblogged; $('#rb').textContent = j.reblogged ? '🔁 Reblogged' : '🔁 Reblog'; };
  if ($('#promo')) $('#promo').onclick = () => { modal(`<h3>Promote this post</h3><p>Honey Dollars you spend are burned and the post shows in the <b>Promoted</b> feed, ranked by the total spent.${P.promoted ? ` Already promoted with ${money(P.promoted)}.` : ''}</p><label>Amount (HD) <small>you have ${amt(me.dollars)}</small></label><input id="pa" type="number" step="0.001" min="0.001"><div class="row" style="margin-top:14px"><button class="btn go" id="pok">Promote</button><button class="btn ghost" onclick="closeModal()">Cancel</button></div>`);
    $('#pok').onclick = async () => { try { await api(`post/${P.id}/promote`, { body: { amount: +$('#pa').value } }); closeModal(); toast('Promoted!'); refreshMe(); postPage(author, permlink); } catch (e) { toast(e.message); } }; };
  $('#share').onclick = async () => { const u = location.origin + postUrl(P); try { if (navigator.share) await navigator.share({ title: P.title, url: u }); else { await navigator.clipboard.writeText(u); toast('Link copied'); } } catch (_) {} };
  if ($('#edit')) $('#edit').onclick = () => isComment ? null : go(`/write?edit=${P.id}`);
  if ($('#del')) $('#del').onclick = async () => { if (!confirm('Delete this post?')) return; try { await api('post/' + P.id, { method: 'DELETE' }); toast('Deleted'); go('/@' + me.name); } catch (e) { toast(e.message); } };
  if ($('#mpin')) $('#mpin').onclick = async () => { await api(`community/${d.community.id}/pin`, { body: { post: P.id } }); postPage(author, permlink); };
  if ($('#mmute')) $('#mmute').onclick = async () => { await api(`community/${d.community.id}/mutepost`, { body: { post: P.id } }); postPage(author, permlink); };
  postExtras(P, isComment);
  if (location.hash === '#comments') setTimeout(() => $('#comments').scrollIntoView(), 50);
}
// reading time, table of contents, bookmark and edit history (things hive.blog doesn't show)
function pollHtml(P) {
  const p = P.poll, total = p.counts.reduce((a, b) => a + b, 0), closed = Date.now() > p.ends, show = closed || p.mine !== null || !me;
  return `<div class="poll card" id="poll"><b>📊 ${esc(p.q)}</b>${p.options.map((o, i) => { const pc = total ? Math.round(100 * p.counts[i] / total) : 0;
    return show ? `<div class="popt-r${p.mine === i ? ' mine' : ''}"><span style="width:${pc}%"></span><em>${esc(o)}${p.mine === i ? ' ✓' : ''}</em><b>${pc}%</b></div>` : `<button class="btn ghost popt-b" data-c="${i}">${esc(o)}</button>`; }).join('')}
    <small class="dim">${total} vote${total === 1 ? '' : 's'} · ${closed ? 'closed' : 'closes ' + until(p.ends)}${!me && !closed ? ' · log in to vote' : ''}</small></div>`;
}
function bindPoll(P) { $$('#poll [data-c]').forEach(b => b.onclick = async () => { try { const j = await api(`post/${P.id}/poll`, { body: { choice: +b.dataset.c } }); P.poll = j.post.poll; $('#poll').outerHTML = pollHtml(P); bindPoll(P); } catch (e) { toast(e.message); } }); }
function postExtras(P, isComment) {
  const box = $('.article > .md'); if (!box) return;
  if (P.poll && !$('#poll')) { box.insertAdjacentHTML('afterend', pollHtml(P)); bindPoll(P); }
  const mins = Math.max(1, Math.round((P.words || 0) / 230)), meta = $('.article .meta small.dim');
  if (meta) { meta.insertAdjacentHTML('beforeend', `${isComment ? '' : ` · ${mins} min read`}${P.revisions ? ` · <button class="linkish" id="hist">edited ${P.revisions}×</button>` : ''}`); }
  const hs = [...box.querySelectorAll('h1,h2,h3')]; hs.forEach((h, i) => { h.id = 'h-' + i + '-' + h.textContent.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40); });
  if (!isComment && hs.length >= 3) box.insertAdjacentHTML('beforebegin', `<details class="toc card" open><summary>Contents</summary><ol>${hs.map(h => `<li class="l${h.tagName[1]}"><a href="#${h.id}">${esc(h.textContent)}</a></li>`).join('')}</ol></details>`);
  $$('.toc a').forEach(a => a.onclick = e => { e.preventDefault(); document.getElementById(a.getAttribute('href').slice(1)).scrollIntoView({ behavior: 'smooth' }); });
  const row = $('.pfoot .row'); if (row && me) { row.insertAdjacentHTML('afterbegin', `<button class="btn small ghost" id="bm" aria-pressed="${P.bookmarked}">${P.bookmarked ? '🔖 Saved' : '🔖 Save'}</button>`);
    $('#bm').onclick = async () => { const j = await api(`post/${P.id}/bookmark`, { body: {} }); P.bookmarked = j.bookmarked; $('#bm').textContent = j.bookmarked ? '🔖 Saved' : '🔖 Save'; $('#bm').setAttribute('aria-pressed', j.bookmarked); toast(j.bookmarked ? 'Saved to your bookmarks' : 'Removed from bookmarks'); }; }
  if ($('#hist')) $('#hist').onclick = () => history2(P);
  // reading progress bar
  if (!isComment) { let bar = $('#rprog'); if (!bar) { document.body.insertAdjacentHTML('beforeend', '<div id="rprog"></div>'); bar = $('#rprog'); }
    const upd = () => { if (!document.contains(box)) { bar.style.width = 0; removeEventListener('scroll', upd); return; } const r = box.getBoundingClientRect(); bar.style.width = Math.max(0, Math.min(100, (innerHeight - r.top) / r.height * 100)) + '%'; };
    addEventListener('scroll', upd, { passive: true }); upd(); }
}
function lineDiff(a, b) { // small line diff: which lines were removed and added between two versions
  const A = a.split('\n'), B = b.split('\n'), n = A.length, m = B.length; if (n * m > 4e6) return B.map(x => ['=', x]);
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1)); for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = []; let i = 0, j = 0; while (i < n && j < m) { if (A[i] === B[j]) { out.push(['=', A[i]]); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) out.push(['-', A[i++]]); else out.push(['+', B[j++]]); }
  while (i < n) out.push(['-', A[i++]]); while (j < m) out.push(['+', B[j++]]); return out;
}
async function history2(P) {
  const { versions: V } = await api(`post/${P.id}/history`); let k = V.length - 1;
  const show = () => { const v = V[k], pv = V[k - 1];
    $('#hv').innerHTML = `<p class="dim">${new Date(v.at).toLocaleString()}${v.current ? ' · current' : ''}</p>${pv ? `<div class="diff">${lineDiff((pv.title ? '# ' + pv.title + '\n' : '') + pv.body, (v.title ? '# ' + v.title + '\n' : '') + v.body).filter(d => d[0] !== '=' || d[1].trim()).map(([t, l]) => `<div class="d${t === '+' ? 'a' : t === '-' ? 'r' : ''}">${t === '=' ? '&nbsp;' : t} ${esc(l)}</div>`).join('')}</div>` : `<div class="md">${md(v.body)}</div>`}`;
    $$('#hl button').forEach((b, i) => b.classList.toggle('on', i === k)); };
  modal(`<h3>Edit history</h3><div class="row wrap" id="hl">${V.map((v, i) => `<button class="btn small ghost">${i === 0 ? 'Original' : v.current ? 'Current' : 'Edit ' + i}</button>`).join('')}</div><div id="hv" class="hv"></div><div class="row"><button class="btn" id="hx">Close</button></div>`);
  $$('#hl button').forEach((b, i) => b.onclick = () => { k = i; show(); }); $('#hx').onclick = closeModal; show();
}
// @mention suggestions in any text box (editor, comments, waves)
document.addEventListener('input', async e => {
  const t = e.target; if (!(t instanceof HTMLTextAreaElement)) return;
  const before = t.value.slice(0, t.selectionStart), m = before.match(/(^|\s)@([a-z0-9-]{1,20})$/i); let box = $('#mentionbox');
  if (!m) { box && box.remove(); return; }
  const { users } = await api('users/suggest?q=' + encodeURIComponent(m[2])).catch(() => ({ users: [] }));
  if (!users.length) { box && box.remove(); return; }
  if (!box) { document.body.insertAdjacentHTML('beforeend', '<div id="mentionbox" class="menu" role="listbox"></div>'); box = $('#mentionbox'); }
  const r = t.getBoundingClientRect(); box.style.cssText = `position:absolute;left:${r.left + scrollX + 8}px;top:${r.bottom + scrollY - 6}px;z-index:60;min-width:200px`;
  box.innerHTML = users.map(u => `<button type="button" data-u="${u.name}">${av(u.name, u.hue, u.avatar, 'sm')} <b>@${u.name}</b> <small class="dim">${esc(u.display)} · ${u.rep}</small></button>`).join('');
  box.querySelectorAll('[data-u]').forEach(b => b.onmousedown = ev => { ev.preventDefault(); const pos = t.selectionStart, start = pos - m[2].length; t.setRangeText(b.dataset.u + ' ', start, pos, 'end'); t.focus(); box.remove(); t.dispatchEvent(new Event('input')); });
});
document.addEventListener('focusout', e => { if (e.target instanceof HTMLTextAreaElement) setTimeout(() => { const b = $('#mentionbox'); b && b.remove(); }, 150); });
// ---------- Discover: tags, authors, communities and top posts of the week ----------
async function discover() {
  $('#view').innerHTML = `<div class="layout"><aside class="left">${leftNav()}</aside><section><h1 class="ftitle">Discover</h1><p class="dim">What people are reading, writing and rewarding this week.</p><div id="dsc"><p class="dim pad">Loading…</p></div></section><aside class="right">${rewardsBox()}</aside></div>`;
  const d = await api('discover');
  $('#dsc').innerHTML = `<div class="card"><h3>Trending tags</h3><div class="chips">${d.tags.map(t => `<a class="chip" href="/trending/${t.tag}" data-nav>#${esc(t.tag)}</a>`).join('') || '<span class="dim">No posts this week yet.</span>'}</div></div>
    ${d.top.length ? `<h3 class="sub">Top earning posts this week</h3><div id="dtop">${d.top.map(card).join('')}</div>` : ''}
    <div class="card"><h3>Authors to follow</h3>${d.authors.map(u => `<div class="hrow"><span>${av(u.name, u.hue, u.avatar, 'sm')} <a href="/@${u.name}" data-nav><b>${esc(u.display || u.name)}</b></a> <small class="dim">@${u.name} · ${u.rep}</small></span></div>`).join('') || '<p class="dim">Nobody yet.</p>'}</div>
    <div class="card"><h3>Busy communities</h3>${d.communities.map(c => `<div class="hrow"><span><a href="/c/${c.id}" data-nav><b>${esc(c.title)}</b></a><br><small class="dim">${esc((c.about || '').slice(0, 90))} · ${c.subs} members</small></span></div>`).join('') || '<p class="dim">None yet.</p>'}</div>
    ${d.waves.length ? `<div class="card"><h3>Popular waves</h3>${d.waves.map(waveCard).join('')}</div>` : ''}`;
  bindVotes($('#dsc'), [...d.top, ...d.waves], null);
}
// ---------- waves: short posts, like Ecency waves / threads ----------
async function waves() {
  $('#view').innerHTML = `<div class="layout"><aside class="left">${leftNav()}</aside><section><h1 class="ftitle">Waves</h1><p class="dim">Short posts up to 500 characters. They earn rewards from votes like any post.</p>
    ${me ? `<form class="card wavebox" id="wf"><textarea id="wt" rows="3" maxlength="500" placeholder="What's happening? Use #tags and @mentions"></textarea><div class="row between"><small class="dim" id="wc">500</small><button class="btn go small">Post wave</button></div></form>` : `<div class="card"><a href="/login" data-nav>Log in</a> to post a wave.</div>`}
    <div id="list"><p class="dim pad">Loading…</p></div><button class="btn ghost" id="more" hidden>Load more</button></section><aside class="right">${rewardsBox()}</aside></div>`;
  if ($('#wf')) { $('#wt').oninput = () => { $('#wc').textContent = 500 - $('#wt').value.length; };
    $('#wf').onsubmit = async e => { e.preventDefault(); const t = $('#wt').value.trim(); if (!t) return; try { await api('post', { body: { wave: true, body: t } }); toast('Wave posted'); refreshMe(); waves(); } catch (er) { toast(er.message); } }; }
  let off = 0, all = []; const load = async () => { const r = await api('feed/waves?offset=' + off); all = all.concat(r.posts); off += r.posts.length;
    const html = r.posts.map(waveCard).join(''); if (off === r.posts.length) $('#list').innerHTML = html || '<div class="card empty">No waves yet. Be the first!</div>'; else $('#list').insertAdjacentHTML('beforeend', html);
    bindVotes($('#list'), all, null); $('#more').hidden = !r.more; };
  $('#more').onclick = load; load();
}
function waveCard(p) {
  return `<article class="card post wave" data-card="${p.id}"><div class="meta">${av(p.author, p.authorHue, p.authorAvatar, 'sm')}${userLink(p.author, p.authorRep)} · <a class="dim" href="${postUrl(p)}" data-nav>${ago(p.created)}</a></div>
    <div class="md">${md(p.body || p.excerpt)}</div><div class="foot">${voteBar(p)}<a class="dim" href="${postUrl(p)}#comments" data-nav>💬 ${p.replies}</a></div></article>`;
}
async function bookmarks() {
  if (need()) return; const { posts } = await api('bookmarks');
  $('#view').innerHTML = `<div class="layout"><aside class="left">${leftNav()}</aside><section><h1 class="ftitle">Bookmarks</h1><div id="list">${posts.map(p => p.wave ? waveCard(p) : card(p)).join('') || '<div class="card empty">Nothing saved yet. Press 🔖 Save on any post to keep it here.</div>'}</div></section><aside class="right"></aside></div>`;
  bindVotes($('#list'), posts, null);
}
async function drafts() {
  if (need()) return; const { drafts: D } = await api('drafts');
  $('#view').innerHTML = `<div class="narrow"><div class="row between"><h1>Drafts</h1><a class="btn go" href="/write" data-nav>New post</a></div><p class="dim">Drafts are saved to your account, so you can pick them up on any device. Scheduled posts publish on their own.</p>
    <div class="card">${D.map(d => `<div class="hrow"><span><a href="/write?draft=${d.id}" data-nav><b>${esc(d.title || 'Untitled')}</b></a><br><small class="dim">${d.at ? `⏰ Publishes ${new Date(d.at).toLocaleString()} (${until(d.at)})` : 'Edited ' + ago(d.updated)}${d.error ? ` · <span class="err">${esc(d.error)}</span>` : ''}</small></span><button class="btn small ghost" data-ddel="${d.id}">Delete</button></div>`).join('') || '<p class="dim">No drafts yet.</p>'}</div></div>`;
  $$('[data-ddel]').forEach(b => b.onclick = async () => { if (!confirm('Delete this draft?')) return; await api('drafts/' + b.dataset.ddel, { method: 'DELETE' }); drafts(); });
}
const replyBox = (pid, text = '', editing) => `<form class="reply" id="rf-${pid}"><textarea rows="${editing ? 5 : 3}" maxlength="60000" placeholder="Write a comment (Markdown works)">${esc(text)}</textarea><div class="prev md" hidden></div>
  <div class="row"><button class="btn small go">${editing ? 'Save' : 'Comment'}</button><button type="button" class="btn small ghost" data-prev>Preview</button>${pid && text !== undefined && (editing || document.getElementById('rb-' + pid)) ? '<button type="button" class="btn small ghost" data-cancel>Cancel</button>' : ''}</div></form>`;
function commentHtml(c) {
  return `<div class="cmt" data-card="${c.id}" style="--d:${Math.min(c.depth, 6)}"><div class="meta">${av(c.author, c.authorHue, c.authorAvatar, 'sm')}${userLink(c.author, c.authorRep)} · <a class="dim" href="${postUrl(c)}" data-nav>${ago(c.created)}</a>${c.edited ? ' <small class="dim">(edited)</small>' : ''} <button class="linkish" data-collapse>[–]</button></div>
    <div class="cbody"><div class="md">${md(c.body)}</div><div class="foot">${voteBar(c)}<button class="linkish" data-reply="${c.id}">Reply</button>${me && me.name === c.author && !c.paid ? `<button class="linkish" data-cedit="${c.id}">Edit</button>` : ''}</div><div id="rb-${c.id}"></div>
    ${c.children.map(commentHtml).join('')}</div></div>`;
}

// ---------- editor ----------
async function write() {
  if (need()) return;
  const qs = new URLSearchParams(location.search), editId = qs.get('edit');
  let draft = JSON.parse(localStorage.getItem('hc_draft') || '{}'), P = null;
  if (editId) { P = (await api('post/' + editId)).post; draft = { title: P.title, body: P.body, tags: P.tags.join(' '), community: P.community }; }
  let draftId = qs.get('draft'); if (draftId && !P) { const d = (await api('drafts')).drafts.find(x => x.id === draftId); if (d) draft = d; else draftId = null; }
  const comms = (await api('communities')).communities.filter(c => c.subscribed || c.id === (qs.get('community') || draft.community));
  $('#view').innerHTML = `<div class="editor"><div class="ecol"><h1>${P ? 'Edit post' : 'Write a post'}</h1>
    <input id="et" type="text" maxlength="255" placeholder="Title" value="${esc(draft.title || '')}">
    <div class="tb">${[['B', '**', '**', 'Bold'], ['I', '*', '*', 'Italic'], ['H', '## ', '', 'Heading'], ['❝', '> ', '', 'Quote'], ['•', '- ', '', 'List'], ['🔗', '[', '](https://)', 'Link'], ['🖼', '![](', ')', 'Image URL'], ['</>', '```\n', '\n```', 'Code'], ['—', '\n---\n', '', 'Divider']].map(([l, a, z, t]) => `<button type="button" data-a="${esc(a)}" data-z="${esc(z)}" title="${t}">${l}</button>`).join('')}<span class="dim">Markdown · paste image links · YouTube links embed</span></div>
    <div class="tb2"><button type="button" class="btn small ghost" id="eup">📷 Upload image</button><small class="dim">or paste / drop images into the text</small></div>
    <textarea id="eb" rows="18" maxlength="60000" placeholder="Tell your story…">${esc(draft.body || '')}</textarea>
    <input id="eg" type="text" placeholder="Tags (up to 10, separated by spaces), e.g. photography travel" value="${esc(draft.tags || '')}">
    <div class="row">${P ? '' : `<label class="lab">Post in <select id="ec"><option value="">My blog</option>${comms.map(c => `<option value="${c.id}" ${(qs.get('community') || draft.community) === c.id ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select></label>
      <label class="lab">Rewards <select id="ep"><option value="50">50% Honey Dollars / 50% Honey Power</option><option value="100">100% Honey Power</option><option value="decline">Decline payout</option></select></label>`}</div>
    ${P ? '' : `<details class="bensbox" id="pollbox"><summary>📊 Add a poll <small class="dim">readers vote on it</small></summary><input id="pq" type="text" maxlength="200" placeholder="Your question"><div id="po">${[1, 2].map(i => `<input class="popt" type="text" maxlength="80" placeholder="Option ${i}">`).join('')}</div><div class="row"><button type="button" class="btn small ghost" id="padd">+ Option</button><label class="lab">Open for <select id="pd"><option value="1">1 day</option><option value="3" selected>3 days</option><option value="7">7 days</option><option value="14">14 days</option></select></label></div></details>`}
    ${P ? '' : `<details class="bensbox"><summary>Beneficiaries <small class="dim">share part of your author reward</small></summary><div id="bl"></div><button type="button" class="btn small ghost" id="badd">+ Add beneficiary</button></details>`}
    <div class="row wrap"><button class="btn go" id="epub">${P ? 'Save changes' : 'Publish'}</button>${P ? '' : `<button class="btn" id="esave">Save draft</button><button class="btn" id="esch">${draft.at ? '⏰ ' + new Date(draft.at).toLocaleString() : '⏰ Schedule'}</button><button class="btn ghost" id="eclear">Clear</button>`}<span class="dim" id="esaved"></span></div>
    <input type="file" id="eimg" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden></div>
    <div class="ecol"><h3 class="dim">Preview</h3><div class="card preview"><h1 id="pt"></h1><div class="md" id="pb"></div></div></div></div>`;
  const prev = () => { $('#pt').textContent = $('#et').value; $('#pb').innerHTML = md($('#eb').value); if (!P) { localStorage.setItem('hc_draft', JSON.stringify({ title: $('#et').value, body: $('#eb').value, tags: $('#eg').value, community: $('#ec').value })); $('#esaved').textContent = 'Draft saved'; } };
  ['#et', '#eb', '#eg'].forEach(s => $(s).oninput = prev); if ($('#ec')) $('#ec').onchange = prev; prev();
  $$('.tb [data-a]').forEach(b => b.onclick = () => { const t = $('#eb'), s = t.selectionStart, e = t.selectionEnd, sel = t.value.slice(s, e); t.setRangeText(b.dataset.a + sel + b.dataset.z, s, e, 'end'); t.focus(); prev(); });
  const addBen = (a = '', pct = 10) => { $('#bl').insertAdjacentHTML('beforeend', `<div class="row ben"><input placeholder="account" value="${esc(a)}" class="ba"><input type="number" min="1" max="100" value="${pct}" class="bp" style="width:90px"> %<button type="button" class="linkish" onclick="this.parentElement.remove()">Remove</button></div>`); };
  if ($('#badd')) $('#badd').onclick = () => addBen();
  if ($('#padd')) $('#padd').onclick = () => { if ($$('.popt').length < 6) $('#po').insertAdjacentHTML('beforeend', `<input class="popt" type="text" maxlength="80" placeholder="Option ${$$('.popt').length + 1}">`); };
  if (draft.beneficiaries && draft.beneficiaries.length) draft.beneficiaries.forEach(x => addBen(x.account, x.pct)); if ($('#ep') && draft.payout) $('#ep').value = draft.payout;
  // images: upload button, paste and drag-and-drop all upload and insert Markdown
  const upImgs = async files => { for (const f of [...files].filter(x => /^image\//.test(x.type))) { const t = $('#eb'), mark = `![Uploading ${f.name || 'image'}…]()`; t.setRangeText(mark + '\n', t.selectionStart, t.selectionEnd, 'end'); prev();
      try { const r = await fetch('/api/image', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': f.type }, body: f }); const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Upload failed'); t.value = t.value.replace(mark, `![${(f.name || 'image').replace(/\.\w+$/, '').replace(/[\[\]]/g, '')}](${j.url})`); }
      catch (e) { t.value = t.value.replace(mark + '\n', ''); toast(e.message); } prev(); } };
  $('#eup').onclick = () => $('#eimg').click(); $('#eimg').onchange = e => { upImgs(e.target.files); e.target.value = ''; };
  $('#eb').addEventListener('paste', e => { const fs2 = [...(e.clipboardData || {}).files || []]; if (fs2.length) { e.preventDefault(); upImgs(fs2); } });
  $('#eb').addEventListener('dragover', e => { e.preventDefault(); $('#eb').classList.add('drop'); }); $('#eb').addEventListener('dragleave', () => $('#eb').classList.remove('drop'));
  $('#eb').addEventListener('drop', e => { $('#eb').classList.remove('drop'); if (e.dataTransfer.files.length) { e.preventDefault(); upImgs(e.dataTransfer.files); } });
  const fields = () => ({ id: draftId || undefined, title: $('#et').value, body: $('#eb').value, tags: $('#eg').value, community: $('#ec') ? $('#ec').value : '', payout: $('#ep') ? $('#ep').value : '50', beneficiaries: $$('.ben').map(r => ({ account: r.querySelector('.ba').value, pct: +r.querySelector('.bp').value })) });
  const saveDraft = async at => { const j = await api('drafts', { body: { ...fields(), at } }); draftId = j.draft.id; history.replaceState(null, '', '/write?draft=' + draftId); localStorage.removeItem('hc_draft'); return j.draft; };
  if ($('#esave')) $('#esave').onclick = async () => { try { await saveDraft(); toast('Draft saved to your account'); $('#esaved').textContent = 'Saved ' + new Date().toLocaleTimeString(); } catch (e) { toast(e.message); } };
  if ($('#esch')) $('#esch').onclick = () => { const d0 = new Date(draft.at || Date.now() + 3600e3), loc = new Date(d0 - d0.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
    modal(`<h3>Schedule this post</h3><p class="dim">It publishes on its own at this time (your local time), with your current settings.</p><input type="datetime-local" id="sat" value="${loc}"><div class="row"><button class="btn go" id="sok">Schedule</button>${draft.at ? '<button class="btn ghost" id="sun">Unschedule</button>' : ''}<button class="btn ghost" id="sx">Cancel</button></div>`);
    $('#sx').onclick = closeModal; if ($('#sun')) $('#sun').onclick = async () => { const d = await saveDraft(); draft.at = d.at; closeModal(); $('#esch').textContent = '⏰ Schedule'; toast('No longer scheduled; kept as a draft'); };
    $('#sok').onclick = async () => { try { const d = await saveDraft(new Date($('#sat').value).toISOString()); draft.at = d.at; closeModal(); toast('Scheduled for ' + new Date(d.at).toLocaleString()); go('/drafts'); } catch (e) { toast(e.message); } }; };
  if ($('#eclear')) $('#eclear').onclick = () => { if (!confirm('Clear this draft?')) return; localStorage.removeItem('hc_draft'); write(); };
  $('#epub').onclick = async () => {
    const body = { title: $('#et').value, body: $('#eb').value, tags: $('#eg').value };
    try { let j; if (P) j = await api('post/' + P.id, { method: 'PATCH', body }); else j = await api('post', { body: { ...body, poll: $('#pq') && $('#pq').value.trim() ? { q: $('#pq').value, options: $$('.popt').map(i => i.value.trim()).filter(Boolean), days: +$('#pd').value } : undefined, community: $('#ec').value, payout: $('#ep').value, beneficiaries: $$('.ben').map(r => ({ account: r.querySelector('.ba').value, pct: +r.querySelector('.bp').value })).filter(x => x.account) } });
      if (!P) { localStorage.removeItem('hc_draft'); if (draftId) api('drafts/' + draftId, { method: 'DELETE' }).catch(() => {}); } toast(P ? 'Saved' : 'Published! Votes add to its payout for ' + INFO.payoutDays + ' days.'); go(postUrl(j.post)); } catch (e) { toast(e.message); }
  };
}

// ---------- profile ----------
async function profile(name, tab = 'blog') {
  if (tab === 'wallet') return wallet(name);
  const commTab = tab === 'communities';
  let d; const kind = ['followers', 'following'].includes(tab) ? tab : null;
  try { d = kind || commTab ? await api(`user/${name}`) : await api(`user/${name}?tab=${tab}`); } catch (e) { $('#view').innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
  const U = d.user, mine = me && me.name === U.name;
  $('#view').innerHTML = `<div class="phead" style="--h:${U.hue}${U.cover ? `;background-image:linear-gradient(#0008,#000c),url('${esc(U.cover)}')` : ''}"><div class="pin2">${av(U.name, U.hue, U.avatar, 'xl')}<div><h1>${esc(U.display)} <span class="rep big">${U.rep}</span></h1><p>@${esc(U.name)}${U.demo ? ' · <span class="tag demo">demo account</span>' : ''}</p><p>${esc(U.about)}</p>
      <small>${U.location ? '📍 ' + esc(U.location) + ' · ' : ''}${U.website ? `<a href="${esc(U.website)}" target="_blank" rel="noopener nofollow">${esc(U.website.replace(/^https:\/\//, ''))}</a> · ` : ''}Joined ${new Date(U.created).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</small>
      <div class="pstats"><a href="/@${U.name}/followers" data-nav><b>${U.followers}</b> followers</a><a href="/@${U.name}/following" data-nav><b>${U.following}</b> following</a><span><b>${U.posts}</b> posts</span><span><b>${U.power.toFixed(0)}</b> Honey Power</span><a href="/@${U.name}/rss" target="_blank">RSS</a></div></div>
      <div class="col">${me && !mine ? `<button class="btn ${U.iFollow ? 'ghost' : 'go'}" id="pf">${U.iFollow ? 'Following' : 'Follow'}</button><button class="btn ghost small" id="pm">${U.iMute ? 'Unmute' : 'Mute'}</button><a class="btn ghost small" href="/@${me.name}/wallet?to=${U.name}" data-nav>Send HONEY</a>` : ''}${mine ? '<button class="btn ghost" id="pset">Edit profile</button>' : ''}</div></div></div>
    <nav class="ptabs">${[['blog', 'Blog'], ['posts', 'Posts'], ['comments', 'Comments'], ['replies', 'Replies'], ['communities', 'Communities'], ['wallet', 'Wallet']].map(([k, l]) => `<a href="/@${U.name}${k === 'blog' ? '' : '/' + k}" data-nav class="${tab === k ? 'on' : ''}">${l}</a>`).join('')}</nav>
    <div class="narrow" id="plist"></div>`;
  if (commTab) { const { communities: cl } = await api(`user/${name}/communities`); $('#plist').innerHTML = cl.map(c => `<div class="card crow"><span class="dot big" style="--h:${c.hue}"></span><div><a href="/c/${c.id}" data-nav><b>${esc(c.title)}</b></a><p class="dim">${esc(c.about)}</p></div><span class="tag">${c.role}</span></div>`).join('') || '<div class="card empty">Not in any community yet.</div>'; }
  else if (kind) { const { users } = await api(`user/${name}/${kind}`); $('#plist').innerHTML = `<h2>${kind === 'followers' ? 'Followers' : 'Following'}</h2>` + (users.map(u => `<div class="card urow">${av(u.name, u.hue, u.avatar)}<div>${userLink(u.name, u.rep)}<br><small class="dim">${esc(u.about || '')}</small></div></div>`).join('') || '<p class="dim">Nobody yet.</p>'); }
  else { const list = d.posts; $('#plist').innerHTML = list.length ? list.map(p => p.parent ? `<article class="card post" data-card="${p.id}"><div class="meta">${userLink(p.author, p.authorRep)} replied to <a href="/@${p.rootAuthor}/${p.rootPermlink}" data-nav>${esc(p.rootTitle || 'a post')}</a> · ${ago(p.created)}</div><a class="body" href="${postUrl(p)}" data-nav><p>${esc(p.excerpt)}</p></a><div class="foot">${voteBar(p)}</div></article>` : card(p)).join('') : '<div class="card empty">Nothing here yet.</div>'; bindVotes($('#plist'), list, null); }
  if ($('#pf')) $('#pf').onclick = async () => { const j = await api(`user/${U.name}/follow`, { body: {} }); toast(j.on ? 'Following @' + U.name : 'Unfollowed'); profile(name, tab); };
  if ($('#pm')) $('#pm').onclick = async () => { const j = await api(`user/${U.name}/mute`, { body: {} }); toast(j.on ? 'Muted. You won\'t see their posts or notifications.' : 'Unmuted'); profile(name, tab); };
  if ($('#pset')) $('#pset').onclick = () => { modal(`<h3>Edit profile</h3>${[['display', 'Display name', U.display], ['about', 'About', U.about], ['location', 'Location', U.location], ['website', 'Website (https://…)', U.website], ['avatar', 'Profile picture URL (https://…)', U.avatar], ['cover', 'Cover image URL (https://…)', U.cover]].map(([k, l, v]) => `<label>${l}</label><input data-k="${k}" value="${esc(v)}">`).join('')}
      <div class="row" style="margin-top:14px"><button class="btn go" id="ps">Save</button><button class="btn ghost" onclick="closeModal()">Cancel</button></div>`);
    $('#ps').onclick = async () => { const body = {}; $$('[data-k]').forEach(i => body[i.dataset.k] = i.value); await api('me', { method: 'PATCH', body }); closeModal(); toast('Profile saved'); await refreshMe(); profile(name, tab); }; };
}

// ---------- wallet ----------
async function wallet(name) {
  let W; try { W = await api('wallet/' + name); } catch (e) { $('#view').innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
  const mine = me && me.name === name, to = new URLSearchParams(location.search).get('to');
  const row = (title, desc, val, acts) => `<div class="wrow"><div><b>${title}</b><p class="dim">${desc}</p></div><div class="wval">${val}${mine && acts ? `<div class="row">${acts}</div>` : ''}</div></div>`;
  $('#view').innerHTML = `<div class="narrow"><div class="row between"><h1>${mine ? 'Your wallet' : '@' + esc(name) + "'s wallet"}</h1><a class="btn ghost small" href="/@${name}" data-nav>← Blog</a></div>
    <p class="note card">Honeycomb points are for this community only. They are not a real cryptocurrency and can't be cashed out.</p>
    ${mine ? `<div class="card"><div class="row between"><b>Voting power</b><span>${W.mana}%</span></div><div class="bar"><i style="width:${W.mana}%"></i></div><small class="dim">Recharges to 100% over 5 days. Your 100% upvote is worth about ${money(W.voteValue)} now.</small>
      <div class="row between" style="margin-top:10px"><b>Resource Credits</b><span>${W.rc}%</span></div><div class="bar rc"><i style="width:${W.rc}%"></i></div><small class="dim">Posting, commenting, voting and transfers use RC. They recharge over 5 days; more Honey Power gives you more.</small></div>` : ''}
    <div class="card wallet">
      ${row('HONEY', 'Tradable points. Power up to vote with more weight.', `${amt(W.honey)} HONEY`, `<button class="btn small" data-w="transfer" data-asset="HONEY">Transfer</button><button class="btn small" data-w="powerup">Power up</button>`)}
      ${row('Honey Power', `Gives your votes weight and earns curation rewards. Power down takes ${INFO.powerDownWeeks || 13} weeks, one part a week.${W.powerDown ? `<br><b>Powering down:</b> ${amt(W.powerDown.left)} HP left, next ${amt(W.powerDown.part)} ${until(W.powerDown.next)}.` : ''}`, `${amt(W.power)} HP`, `<button class="btn small" data-w="powerdown">${W.powerDown ? 'Stop power down' : 'Power down'}</button>`)}
      ${row('Delegations', `Lend Honey Power to another account so their votes are stronger. Taking it back takes 5 days.<br>Voting with <b>${amt(W.effective)} HP</b>.${W.delegationsOut.length ? '<br>Out: ' + W.delegationsOut.map(d => `@${esc(d.to)} ${amt(d.amount)}`).join(', ') : ''}${W.delegationsIn.length ? '<br>In: ' + W.delegationsIn.map(d => `@${esc(d.from)} ${amt(d.amount)}`).join(', ') : ''}${W.returning.length ? '<br>Coming back: ' + W.returning.map(d => amt(d.amount) + ' ' + until(d.at)).join(', ') : ''}`, '', `<button class="btn small" data-w="delegate">Delegate</button>`)}
      ${row('Honey Dollars', 'Steady points worth about $1. Convert to HONEY or move to savings.', `${amt(W.dollars)} HD`, `<button class="btn small" data-w="transfer" data-asset="HD">Transfer</button><button class="btn small" data-w="convert">Convert</button><button class="btn small" data-w="deposit">To savings</button>`)}
      ${row('Savings', `Earns ${Math.round(W.apr * 100)}% a year in Honey Dollars. Withdrawals take 3 days.${(W.withdraws || []).length ? `<br>Coming back: ${W.withdraws.map(w => amt(w.amount) + ' HD ' + until(w.at)).join(', ')}` : ''}`, `${amt(W.savings)} HD`, `<button class="btn small" data-w="withdraw">Withdraw</button>`)}
      ${row('Pending author rewards', `Author share of ${mine ? 'your' : 'their'} posts that are still within ${INFO.payoutDays} days.`, money(W.pendingAuthor), '')}</div>
    <h2>Rewards</h2><div class="card">${W.rewards.length ? W.rewards.map(r => `<div class="hrow"><span>${r.kind === 'author' ? '✍️ Author reward' : '🐝 Curation reward'} · <a href="#" data-goto="${r.post}">${esc(r.title || 'a comment')}</a></span><span><b>${amt(r.amount)}</b> <small class="dim">${ago(r.at)}</small></span></div>`).join('') : '<p class="dim">No rewards yet. Posts pay out after ' + INFO.payoutDays + ' days.</p>'}</div>
    ${mine ? `<h2>History</h2><div class="card">${W.history.length ? W.history.map(h => `<div class="hrow"><span>${esc(h.text)}${h.memo ? ` <small class="dim">“${esc(h.memo)}”</small>` : ''}</span><small class="dim">${ago(h.at)}</small></div>`).join('') : '<p class="dim">Nothing yet.</p>'}</div>` : ''}</div>`;
  $$('[data-goto]').forEach(a => a.onclick = async e => { e.preventDefault(); try { const { post } = await api('post/' + a.dataset.goto); go(postUrl(post)); } catch (er) { toast(er.message); } });
  const done = m => { closeModal(); toast(m); refreshMe(); wallet(name); };
  const form = (title, fields, go2) => { modal(`<h3>${title}</h3>${fields}<div class="row" style="margin-top:14px"><button class="btn go" id="wok">Confirm</button><button class="btn ghost" onclick="closeModal()">Cancel</button></div>`); $('#wok').onclick = async () => { try { await go2(); } catch (e) { toast(e.message); } }; };
  const amountF = (max, unit) => `<label>Amount <small>(you have ${amt(max)} ${unit})</small></label><div class="row"><input id="wa" type="number" step="0.001" min="0.001" max="${max}"><button type="button" class="btn small ghost" onclick="document.getElementById('wa').value='${amt(max)}'">Max</button></div>`;
  $$('[data-w]').forEach(b => b.onclick = () => {
    const k = b.dataset.w;
    if (k === 'transfer') { const asset = b.dataset.asset; form(`Send ${asset}`, `<label>To</label><input id="wt" placeholder="account name" value="${esc(to || '')}">${amountF(asset === 'HD' ? W.dollars : W.honey, asset)}<label>Memo <small>public, optional</small></label><input id="wm" maxlength="200">`,
      async () => { await api('wallet/transfer', { body: { to: $('#wt').value, amount: +$('#wa').value, asset, memo: $('#wm').value } }); done('Sent!'); }); }
    if (k === 'delegate') form('Delegate Honey Power', `<label>To</label><input id="wt" placeholder="account name">${amountF(W.effective, 'HP')}<p class="dim">Set 0 to remove a delegation. Removed Honey Power comes back after 5 days.</p>`, async () => { await api('wallet/delegate', { body: { to: $('#wt').value, amount: +$('#wa').value } }); done('Delegation updated'); });
    if (k === 'powerup') form('Power up', amountF(W.honey, 'HONEY') + '<p class="dim">Honey Power makes your votes stronger. Powering it down later takes 13 weeks.</p>', async () => { await api('wallet/powerup', { body: { amount: +$('#wa').value } }); done('Powered up!'); });
    if (k === 'powerdown') { if (W.powerDown) { if (confirm('Stop the power down?')) api('wallet/powerdown', { body: { amount: 0 } }).then(() => done('Power down stopped')); return; }
      form('Power down', amountF(W.power, 'HP') + '<p class="dim">You get 1/13 back as HONEY every week for 13 weeks. Your votes get weaker as it goes.</p>', async () => { await api('wallet/powerdown', { body: { amount: +$('#wa').value } }); done('Power down started'); }); }
    if (k === 'convert') form('Convert Honey Dollars to HONEY', amountF(W.dollars, 'HD'), async () => { await api('wallet/convert', { body: { amount: +$('#wa').value } }); done('Converted'); });
    if (k === 'deposit') form('Move to savings', amountF(W.dollars, 'HD'), async () => { await api('wallet/savings', { body: { action: 'deposit', amount: +$('#wa').value } }); done('Moved to savings'); });
    if (k === 'withdraw') form('Withdraw from savings', amountF(W.savings, 'HD') + '<p class="dim">Arrives in your Honey Dollars after 3 days.</p>', async () => { await api('wallet/savings', { body: { action: 'withdraw', amount: +$('#wa').value } }); done('Withdrawal started'); });
  });
  if (to && mine) $('[data-w="transfer"]').click();
}

// ---------- communities, tags, notifications, search ----------
async function communities() {
  const { communities: list } = await api('communities');
  $('#view').innerHTML = `<div class="narrow"><div class="row between"><h1>Communities</h1>${me ? '<button class="btn go" id="cnew">Create a community</button>' : ''}</div><input id="cq" type="search" placeholder="Find a community"><div id="cl"></div></div>`;
  const draw = q => { $('#cl').innerHTML = list.filter(c => !q || (c.title + c.about).toLowerCase().includes(q.toLowerCase())).map(c => `<div class="card crow"><span class="dot big" style="--h:${c.hue}"></span><div><a href="/c/${c.id}" data-nav><b>${esc(c.title)}</b></a><p class="dim">${esc(c.about)}</p><small class="dim">${c.subs} members · ${c.posts} posts</small></div><button class="btn small ${c.subscribed ? 'ghost' : 'go'}" data-sub="${c.id}">${c.subscribed ? 'Joined ✓' : 'Join'}</button></div>`).join('') || '<div class="card empty">No communities yet.</div>';
    $$('[data-sub]').forEach(b => b.onclick = async () => { if (need()) return; const j = await api(`community/${b.dataset.sub}/subscribe`, { body: {} }); const c = list.find(x => x.id === b.dataset.sub); c.subscribed = j.subscribed; c.subs += j.subscribed ? 1 : -1; refreshMe(); draw($('#cq').value); }); };
  $('#cq').oninput = e => draw(e.target.value); draw('');
  if ($('#cnew')) $('#cnew').onclick = () => { modal(`<h3>Create a community</h3><label>Name</label><input id="cn" maxlength="40"><label>About</label><textarea id="ca" rows="3" maxlength="300"></textarea><label>Rules <small>one per line</small></label><textarea id="cr" rows="4" maxlength="2000"></textarea><div class="row" style="margin-top:14px"><button class="btn go" id="cok">Create</button><button class="btn ghost" onclick="closeModal()">Cancel</button></div>`);
    $('#cok').onclick = async () => { try { const j = await api('community', { body: { title: $('#cn').value, about: $('#ca').value, rules: $('#cr').value } }); closeModal(); await refreshMe(); go('/c/' + j.id); } catch (e) { toast(e.message); } }; };
}
async function tags() { const { tags: t } = await api('tags'); $('#view').innerHTML = `<div class="narrow"><h1>Tags</h1><div class="card"><table class="tt"><thead><tr><th>Tag</th><th>Posts</th><th>Pending payouts</th></tr></thead><tbody>${t.map(x => `<tr><td><a href="/trending/${x.tag}" data-nav>#${esc(x.tag)}</a></td><td>${x.posts}</td><td>${money(x.payout)}</td></tr>`).join('')}</tbody></table></div></div>`; }
async function notifications() {
  if (need()) return; const { notes } = await api('notifications'); me.unread = 0; header();
  const txt = n => ({ vote: `upvoted your post (${n.pct}%)`, reply: 'replied to you', mention: 'mentioned you', follow: 'started following you', reblog: 'reblogged your post', newpost: 'published a new post', transfer: `sent you ${amt(n.amount)} ${n.asset}`, payout: `Your post paid out ${amt(n.amount)}`, schedule: n.text }[n.type] || n.type);
  $('#view').innerHTML = `<div class="narrow"><h1>Notifications</h1><div class="card">${notes.map(n => `<div class="hrow ${n.read ? '' : 'unread'}"><span>${n.from ? userLink(n.from) + ' ' : ''}${txt(n)}${n.title ? ` · <a href="#" data-goto="${n.link}">${esc(n.title)}</a>` : ''}</span><small class="dim">${ago(n.at)}</small></div>`).join('') || '<p class="dim">No notifications yet.</p>'}</div></div>`;
  $$('[data-goto]').forEach(a => a.onclick = async e => { e.preventDefault(); const { post } = await api('post/' + a.dataset.goto); go(postUrl(post)); });
}
async function search() {
  const q = new URLSearchParams(location.search).get('q') || ''; $('#sq').value = q;
  const r = await api('search?q=' + encodeURIComponent(q));
  $('#view').innerHTML = `<div class="narrow"><h1>Results for “${esc(q)}”</h1>${r.users.length ? `<h3>People</h3>${r.users.map(u => `<div class="card urow">${av(u.name, u.hue, u.avatar)}<div>${userLink(u.name, u.rep)} <b>${esc(u.display)}</b><br><small class="dim">${esc(u.about)}</small></div></div>`).join('')}` : ''}
    ${r.communities.length ? `<h3>Communities</h3>${r.communities.map(c => `<div class="card crow"><span class="dot big" style="--h:${c.hue}"></span><a href="/c/${c.id}" data-nav><b>${esc(c.title)}</b></a><small class="dim">${c.subs} members</small></div>`).join('')}` : ''}
    <h3>Posts</h3><div id="sl">${r.posts.map(card).join('') || '<p class="dim">No posts match.</p>'}</div></div>`;
  bindVotes($('#sl'), r.posts, null);
}
$('#sf').onsubmit = e => { e.preventDefault(); const q = $('#sq').value.trim(); if (q) go((document.body.classList.contains('onhive') ? '/hive/search?q=' : '/search?q=') + encodeURIComponent(q)); };

async function witnesses() {
  const W = await api('witnesses');
  $('#view').innerHTML = `<div class="narrow"><div class="row between"><h1>Witnesses</h1>${me ? '<button class="btn ghost small" id="wbe">Become a witness</button>' : ''}</div>
    <p class="dim">Witnesses run the servers that keep Honeycomb going. The top 21 by votes are active. Every account can vote for up to 30; votes count by Honey Power.${me ? ` You have ${30 - W.myVotes} votes left.` : ''}</p>
    <div class="card"><table class="tt"><thead><tr><th>#</th><th>Witness</th><th>Votes (HP)</th><th></th></tr></thead><tbody>${W.witnesses.map(w => `<tr class="${w.active ? '' : 'dim'}"><td>${w.rank}</td><td>${userLink(w.name)}${w.demo ? ' <span class="tag demo">demo</span>' : ''}<br><small class="dim">${esc(w.url)}</small></td><td>${Math.round(w.votes)} <small class="dim">· ${w.voters} voters</small></td><td>${me ? `<button class="vote up ${w.voted ? 'on' : ''}" data-wv="${w.name}" aria-label="Vote"><svg viewBox="0 0 20 20"><path d="M10 3l7 9h-4v5H7v-5H3z"/></svg></button>` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="dim">No witnesses yet.</td></tr>'}</tbody></table></div></div>`;
  $$('[data-wv]').forEach(b => b.onclick = async () => { try { const j = await api(`witness/${b.dataset.wv}/vote`, { body: {} }); toast(j.voted ? 'Voted' : 'Vote removed'); witnesses(); } catch (e) { toast(e.message); } });
  if ($('#wbe')) $('#wbe').onclick = () => { modal(`<h3>Become a witness</h3><label>About your node <small>or a link to your announcement post</small></label><input id="wu" maxlength="200"><div class="row" style="margin-top:14px"><button class="btn go" id="wok">Register</button><button class="btn ghost" onclick="closeModal()">Cancel</button></div>`); $('#wok').onclick = async () => { try { await api('witness', { body: { url: $('#wu').value } }); closeModal(); witnesses(); } catch (e) { toast(e.message); } }; };
}
async function proposals() {
  const P = await api('proposals');
  $('#view').innerHTML = `<div class="narrow"><div class="row between"><h1>Proposals</h1>${me ? '<button class="btn go small" id="pnew">Create proposal</button>' : ''}</div>
    <p class="dim">The community fund pays proposals every day. Votes count by Honey Power, and only proposals with more votes than the <b>return proposal</b> get paid. Fund: <b>${amt(P.fund)} HD</b></p>
    ${P.proposals.map(p => `<div class="card prop ${p.isReturn ? 'ret' : ''}"><div class="row between"><div><b>${esc(p.title)}</b><br><small class="dim">${p.isReturn ? 'Votes here set the funding line' : `by ${userLink(p.creator)} → ${userLink(p.receiver)} · ${amt(p.daily)} HD a day · ${p.status}${p.status === 'active' ? ' until ' + new Date(p.end).toLocaleDateString() : ''}${p.paid ? ' · paid ' + amt(p.paid) + ' HD' : ''}`}${p.link ? ` · <a href="${esc(p.link)}" target="_blank" rel="noopener nofollow">details</a>` : ''}</small></div>
      <div class="row">${p.funded ? '<span class="tag fund">Funded</span>' : ''}<span>${Math.round(p.votes)} HP</span>${me ? `<button class="vote up ${p.voted ? 'on' : ''}" data-pv="${p.id}" aria-label="Support"><svg viewBox="0 0 20 20"><path d="M10 3l7 9h-4v5H7v-5H3z"/></svg></button>` : ''}</div></div></div>`).join('')}</div>`;
  $$('[data-pv]').forEach(b => b.onclick = async () => { const j = await api(`proposal/${b.dataset.pv}/vote`, { body: {} }); toast(j.voted ? 'Supported' : 'Support removed'); proposals(); });
  if ($('#pnew')) $('#pnew').onclick = () => { modal(`<h3>Create a proposal</h3><p class="dim">Costs 10 HD (burned). Explain your plan in a post first and link it.</p><label>Title</label><input id="pt2" maxlength="120"><label>Link to your post <small>optional</small></label><input id="pl"><label>Pay to</label><input id="pr" value="${me.name}"><div class="row"><label style="flex:1">HD per day<input id="pd2" type="number" step="0.001" min="0.001"></label><label style="flex:1">Days<input id="pdy" type="number" min="1" max="365" value="30"></label></div><div class="row" style="margin-top:14px"><button class="btn go" id="pok">Create</button><button class="btn ghost" onclick="closeModal()">Cancel</button></div>`);
    $('#pok').onclick = async () => { try { await api('proposal', { body: { title: $('#pt2').value, link: $('#pl').value, receiver: $('#pr').value, daily: +$('#pd2').value, days: +$('#pdy').value } }); closeModal(); refreshMe(); proposals(); } catch (e) { toast(e.message); } }; };
}

// ---------- auth + header ----------
function login() {
  $('#view').innerHTML = `<div class="card authc"><h1>Honeycomb sandbox</h1><p class="dim">Practise writing, voting and earning with play money. The sandbox is for Honeycomb members: <a href="/hive" data-nav>join with an invite link and log in with Hive</a> first, then create a sandbox account here.</p>
    <form id="af"><label>Display name <small>new accounts</small></label><input id="ad" maxlength="40" autocomplete="name"><label>Account name</label><input id="au" maxlength="16" autocomplete="username" placeholder="lowercase, e.g. maya-writes"><label>Password <small>8+ characters</small></label><input id="ap" type="password" autocomplete="current-password">
    <div class="row" style="margin-top:14px"><button class="btn go" id="li">Log in</button><button class="btn ghost" type="button" id="rg">Create account</button></div><p class="err" id="ae"></p></form></div>`;
  const doIt = async path => { try { const j = await api(path, { body: { name: $('#au').value.trim().toLowerCase(), password: $('#ap').value, display: $('#ad').value } }); token = j.token; localStorage.setItem('hc_token', token); me = j.me; header(); go(path === 'register' ? '/communities' : '/trending'); if (path === 'register') toast('Welcome! Join a few communities to fill your feed.'); } catch (e) { $('#ae').textContent = e.message; } };
  $('#af').onsubmit = e => { e.preventDefault(); doIt('login'); }; $('#rg').onclick = () => doIt('register');
}
async function refreshMe() { if (token) try { me = await api('me'); } catch (_) { me = null; } header(); }
function header() {
  if (document.body.classList.contains('onhive')) return HIVE.header();
  $('#right').innerHTML = me ? `<a class="btn go small" href="/write" data-nav>✍️ Write</a><a class="bell" href="/notifications" data-nav aria-label="Notifications">🔔${me.unread ? `<b>${me.unread}</b>` : ''}</a>
    <button class="mebtn" id="mb" aria-label="Account menu">${av(me.name, me.hue, me.avatar, 'sm')}</button>` : `<a class="btn ghost small" href="/login" data-nav>Log in</a><a class="btn go small" href="/login" data-nav>Sign up</a>`;
  if ($('#mb')) $('#mb').onclick = e => { e.stopPropagation(); if ($('.menu')) return $('.menu').remove();
    document.body.insertAdjacentHTML('beforeend', `<div class="menu"><div class="mhead"><b>@${esc(me.name)}</b><small>Rep ${me.rep} · VP ${me.mana}% · RC ${me.rc}%</small></div><a href="/@${me.name}" data-nav>My blog</a><a href="/feed" data-nav>My feed</a><a href="/@${me.name}/wallet" data-nav>Wallet</a><a href="/bookmarks" data-nav>Bookmarks</a><a href="/drafts" data-nav>Drafts</a><a href="/notifications" data-nav>Notifications</a><button id="thm">${document.documentElement.classList.contains('dark') ? '☀️ Light mode' : '🌙 Dark mode'}</button><button id="lo">Log out</button></div>`);
    $('#thm').onclick = () => { const d = document.documentElement.classList.toggle('dark'); try { localStorage.setItem('hc_theme', d ? 'dark' : 'light'); } catch (_) {} $('.menu')?.remove(); };
    $('#lo').onclick = async () => { try { await api('logout', { body: {} }); } catch (_) {} token = ''; localStorage.removeItem('hc_token'); me = null; header(); go('/'); }; };
}
document.addEventListener('click', e => { if (!e.target.closest('.menu,#mb,#hmb')) $('.menu')?.remove(); if (!e.target.closest('.pop,[data-up],[data-down]')) $('.pop')?.remove(); });

// ---------- router ----------
function go(p) { history.pushState(null, '', p); route(); }
function route() {
  const p = decodeURIComponent(location.pathname); closeModal(); $('.menu')?.remove(); $('.pop')?.remove();
  document.body.classList.toggle('onhive', p === '/' || p.startsWith('/hive'));
  if (p === '/' || p.startsWith('/hive')) { $$('nav.main a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '/hive')); if (!location.hash) scrollTo(0, 0); return HIVE.route(); }
  $$('nav.main a').forEach(a => a.classList.toggle('on', p.startsWith(a.getAttribute('href').replace('/trending', '/trending'))));
  let m; const page =
    p === '/' ? () => feed('trending') :
    (m = p.match(/^\/(trending|hot|created|payout|promoted)(?:\/([a-z0-9-]+))?$/)) ? () => feed(m[1], m[2] || '') :
    p === '/feed' ? () => me ? feed('feed') : login() :
    (m = p.match(/^\/c\/([\w-]+)(?:\/(trending|hot|created|payout|promoted))?$/)) ? () => feed(m[2] || 'trending', '', m[1]) :
    (m = p.match(/^\/@([a-z0-9-]+)\/(wallet|posts|comments|replies|followers|following|communities)$/)) ? () => profile(m[1], m[2]) :
    (m = p.match(/^\/@([a-z0-9-]+)\/([\w-]+)$/)) ? () => postPage(m[1], m[2]) :
    (m = p.match(/^\/@([a-z0-9-]+)$/)) ? () => profile(m[1]) :
    ({ '/discover': discover, '/waves': waves, '/bookmarks': bookmarks, '/drafts': drafts, '/write': write, '/communities': communities, '/tags': tags, '/witnesses': witnesses, '/proposals': proposals, '/notifications': notifications, '/search': search, '/login': login })[p] || (() => { $('#view').innerHTML = '<div class="card empty">Page not found. <a href="/" data-nav>Go home</a></div>'; });
  Promise.resolve().then(page).catch(e => { $('#view').innerHTML = `<div class="card empty">${esc(e.message)}</div>`; });
  if (!location.hash) scrollTo(0, 0);
}
document.addEventListener('click', e => { const a = e.target.closest('a[data-nav]'); if (a && !e.metaKey && !e.ctrlKey && a.getAttribute('href')[0] === '/') { e.preventDefault(); go(a.getAttribute('href')); } });
window.onpopstate = route;
(async () => { try { INFO = await api('info'); } catch (_) {} await refreshMe(); route(); setInterval(() => me && refreshMe(), 60000); })();
