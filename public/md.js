// Small, safe Markdown renderer for posts and comments.
// Everything is HTML-escaped first; only the markup below is turned into tags. Links and images must be http(s).
(function () {
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = u => /^https?:\/\//i.test(u) ? u.replace(/"/g, '%22') : null;
  function inline(t) {
    const codes = []; t = t.replace(/`([^`]+)`/g, (_, c) => (codes.push(c), `\u0000${codes.length - 1}\u0000`));
    t = esc(t);
    t = t.replace(/!\[([^\]]*)\]\((\S+?)\)/g, (m, alt, u) => { const s = safeUrl(u.replace(/&amp;/g, '&')); return s ? `<img src="${s}" alt="${alt}" loading="lazy">` : m; });
    t = t.replace(/\[([^\]]+)\]\((\S+?)\)/g, (m, txt, u) => { const s = safeUrl(u.replace(/&amp;/g, '&')); return s ? `<a href="${s}" target="_blank" rel="noopener nofollow ugc">${txt}</a>` : m; });
    t = t.replace(/(^|[\s(])(https?:\/\/[^\s<]+\.(?:png|jpe?g|gif|webp))(?=$|[\s)])/gi, (m, a, u) => `${a}<img src="${u}" alt="" loading="lazy">`);
    t = t.replace(/(^|[\s(])(https?:\/\/[^\s<]+)/g, (m, a, u) => `${a}<a href="${u}" target="_blank" rel="noopener nofollow ugc">${u.length > 60 ? u.slice(0, 57) + '…' : u}</a>`);
    t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>').replace(/~~([^~]+)~~/g, '<del>$1</del>');
    t = t.replace(/(^|[^\w/@])@([a-z][a-z0-9.-]{2,15})/g, '$1<a href="/@$2" data-nav class="mention">@$2</a>');
    t = t.replace(/(^|\s)#([a-z][a-z0-9-]{1,23})\b/g, '$1<a href="/trending/$2" data-nav class="hashtag">#$2</a>');
    return t.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[i])}</code>`);
  }
  function youtube(line) { const m = line.trim().match(/^https?:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{11})\S*$/); return m ? `<div class="embed"><iframe src="https://www.youtube-nocookie.com/embed/${m[1]}" title="YouTube video" allowfullscreen loading="lazy"></iframe></div>` : null; }
  window.md = function (src) {
    const lines = String(src || '').replace(/\r/g, '').split('\n'), out = []; let i = 0;
    while (i < lines.length) {
      let l = lines[i];
      if (/^```/.test(l)) { const buf = []; i++; while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]); i++; out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`); continue; }
      if (/^#{1,6}\s/.test(l)) { const n = l.match(/^#+/)[0].length; out.push(`<h${Math.min(6, n + 1)}>${inline(l.replace(/^#+\s*/, ''))}</h${Math.min(6, n + 1)}>`); i++; continue; }
      if (/^(-{3,}|\*{3,})\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
      if (/^>\s?/.test(l)) { const buf = []; while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, '')); out.push(`<blockquote>${window.md(buf.join('\n'))}</blockquote>`); continue; }
      if (/^\s*[-*+]\s+/.test(l)) { const buf = []; while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) buf.push(`<li>${inline(lines[i++].replace(/^\s*[-*+]\s+/, ''))}</li>`); out.push(`<ul>${buf.join('')}</ul>`); continue; }
      if (/^\s*\d+[.)]\s+/.test(l)) { const buf = []; while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) buf.push(`<li>${inline(lines[i++].replace(/^\s*\d+[.)]\s+/, ''))}</li>`); out.push(`<ol>${buf.join('')}</ol>`); continue; }
      if (/^\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
        const row = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()); const head = row(l); i += 2; const rows = [];
        while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) rows.push(row(lines[i++]));
        out.push(`<div class="tablewrap"><table><thead><tr>${head.map(h => `<th>${inline(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`); continue;
      }
      const yt = youtube(l); if (yt) { out.push(yt); i++; continue; }
      if (!l.trim()) { i++; continue; }
      const buf = []; while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|>|\s*[-*+]\s|\s*\d+[.)]\s|(-{3,}|\*{3,})\s*$)/.test(lines[i]) && !youtube(lines[i])) buf.push(inline(lines[i++]));
      out.push(`<p>${buf.join('<br>')}</p>`);
    }
    return out.join('\n');
  };
})();
