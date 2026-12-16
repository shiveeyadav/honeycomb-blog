# python3 tools/new-features-test.py  (server on :3955 with SEED_DEMO=1); waves, images, history, bookmarks, drafts, schedule, dark mode
from playwright.sync_api import sync_playwright
import json, urllib.request, random, struct, zlib, datetime
U='http://localhost:3955'
def req(p,b=None,tok=None,m=None,raw=None,ct='application/json'):
    data = raw if raw is not None else (json.dumps(b).encode() if b is not None else None)
    r=urllib.request.Request(U+'/api/'+p,data=data,headers={'Content-Type':ct,**({'Authorization':'Bearer '+tok} if tok else {})},method=m or ('POST' if data is not None else 'GET'))
    try: return json.loads(urllib.request.urlopen(r).read())
    except urllib.error.HTTPError as e: return {'status':e.code,**json.loads(e.read())}
n='qa-'+str(random.randint(1000,9999)); tok=req('register',{'name':n,'password':'secret123','display':'QA'})['token']
def png():
    raw=b''.join(b'\x00'+bytes([200,150,40]*8) for _ in range(8)); c=lambda t,d: struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d)&0xffffffff)
    return b'\x89PNG\r\n\x1a\n'+c(b'IHDR',struct.pack('>IIBBBBB',8,8,8,2,0,0,0))+c(b'IDAT',zlib.compress(raw))+c(b'IEND',b'')
ok=lambda c,msg: print(('PASS ' if c else 'FAIL ')+msg)
im=req('image',raw=png(),tok=tok,ct='image/png'); ok('url' in im,'image upload '+str(im)[:80])
ok(urllib.request.urlopen(im['url']).headers['Content-Type']=='image/png','image served')
ok(req('image',raw=b'<svg></svg>'*300,tok=tok,ct='image/svg+xml').get('status')==400,'svg rejected')
w=req('post',{'wave':True,'body':'First wave! #hello @nobody'},tok); ok(w.get('post',{}).get('wave'),'wave posted')
ok(req('post',{'wave':True,'body':'x'*600},tok).get('status')==400,'long wave rejected')
wf=req('feed/waves'); ok(any(p['id']==w['post']['id'] for p in wf['posts']),'wave in waves feed')
tf=req('feed/created'); ok(not any(p['id']==w['post']['id'] for p in tf['posts']),'wave not in posts feed')
po=req('post',{'title':'Guide to bees','body':'# Intro\nhello\n## Part one\nmore\n## Part two\nend\n![x]('+im['url']+')','tags':'bees'},tok)['post']
ok(po['image']==im['url'],'uploaded image becomes thumbnail')
e1=req('post/'+po['id'],{'body':'# Intro\nhello edited\n## Part one\nmore\n## Part two\nend'},tok,m='PATCH'); h=req('post/'+po['id']+'/history'); ok(len(h['versions'])==2 and h['versions'][0]['body'].endswith(')'),'edit history 2 versions')
bm=req('post/'+po['id']+'/bookmark',{},tok); ok(bm['bookmarked'],'bookmark on'); ok(len(req('bookmarks',tok=tok)['posts'])==1,'bookmarks list')
d=req('drafts',{'title':'Later post','body':'Some text here','tags':'later'},tok)['draft']; ok(d['id'] and not d.get('at'),'draft saved')
d2=req('drafts',{'id':d['id'],'title':'Later post','body':'Some text here','tags':'later','at':(datetime.datetime.utcnow()+datetime.timedelta(seconds=35)).isoformat()+'Z'},tok)
ok(d2.get('draft',{}).get('at'),'scheduled '+str(d2)[:60])
ok(req('drafts',{'title':'x','body':'y','at':'2020-01-01T00:00:00Z'},tok).get('status')==400,'past time rejected')
print('waiting for scheduler…'); import time; time.sleep(62)
ok(len(req('drafts',tok=tok)['drafts'])==0,'scheduled draft published'); ok(any(p['title']=='Later post' for p in req('feed/created')['posts']),'scheduled post is live')
with sync_playwright() as p:
    br=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    for name,vp in [('desk',{'width':1400,'height':900}),('phone',{'width':390,'height':844})]:
        pg=br.new_page(viewport=vp); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e))); pg.route('**/fonts.g*/**',lambda r:r.abort()); pg.on('dialog',lambda d:d.accept())
        pg.goto(U); pg.evaluate(f"localStorage.setItem('hc_token','{tok}')")
        pg.goto(U+'/@'+n+'/'+po['permlink']); pg.wait_for_selector('.toc'); ok(pg.is_visible('#bm') and 'min read' in pg.text_content('.article .meta'),name+' toc, read time, bookmark')
        pg.click('#hist'); pg.wait_for_selector('.diff'); ok(pg.evaluate("document.querySelectorAll('.diff .da').length")>=1,name+' history diff'); pg.screenshot(path=f'/tmp/hc_hist_{name}.png'); pg.click('#hx')
        pg.goto(U+'/waves'); pg.wait_for_selector('#wt'); pg.fill('#wt','Wave from the UI '+name); pg.click('#wf button'); pg.wait_for_timeout(900); ok('Wave from the UI '+name in pg.text_content('#list'),name+' wave via UI')
        pg.goto(U+'/write'); pg.wait_for_selector('#eb'); pg.fill('#et','Editor test '+name); pg.set_input_files('#eimg',files=[{'name':'pic.png','mimeType':'image/png','buffer':png()}]); pg.wait_for_timeout(1000)
        ok('/img/' in pg.input_value('#eb'),name+' editor image upload'); pg.click('#esave'); pg.wait_for_timeout(600); ok('draft=' in pg.url,name+' saved to server draft')
        pg.goto(U+'/drafts'); pg.wait_for_selector('.hrow'); ok('Editor test' in pg.text_content('#view'),name+' drafts page')
        pg.click('#mb'); pg.click('#thm'); pg.goto(U+'/trending'); pg.wait_for_selector('.post'); pg.screenshot(path=f'/tmp/hc_dark_{name}.png')
        pg.evaluate("localStorage.setItem('hc_theme','light')")
        ok(not errs, name+' errors '+str(errs))
    br.close()
