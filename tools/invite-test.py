# Server: DATA_DIR=/tmp/hc PORT=3955 SEED_DEMO=1 HIVE_API=http://localhost:4998 HIVE_BENEFICIARY=honeycomb-app HIVE_BENEFICIARY_PCT=5 node server.js, plus node tools/hive-mock-node.js
from playwright.sync_api import sync_playwright
import json
U='http://localhost:3955'
ok=lambda c,m: print(('PASS ' if c else 'FAIL ')+m)
INIT="""window.__kc=[]; window.hive_keychain={}; ['requestVote','requestPost','requestCustomJson','requestBroadcast'].forEach(n=>window.hive_keychain[n]=(...a)=>{window.__kc.push([n,a.slice(0,-1)]); setTimeout(()=>a[a.length-1]({success:true}),10);});
window.hive_keychain.requestSignBuffer=(user,msg,role,cb)=>{fetch('http://localhost:4998/sign',{method:'POST',body:JSON.stringify({user,msg})}).then(r=>r.json()).then(j=>cb(j.result?{success:true,result:j.result}:{success:false,message:'cancel'}));};"""
def hive_route(route):
    req=route.request
    import urllib.request
    data=urllib.request.urlopen(urllib.request.Request('http://localhost:4998/',data=req.post_data.encode(),headers={'Content-Type':'application/json'})).read()
    route.fulfill(status=200,content_type='application/json',headers={'Access-Control-Allow-Origin':'*'},body=data)
with sync_playwright() as p:
    br=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    def page():
        ctx=br.new_context(viewport={'width':1300,'height':900}); ctx.add_init_script(INIT); pg=ctx.new_page(); pg.errs=[]; pg.on('pageerror',lambda e:pg.errs.append(str(e)))
        pg.route('https://api.hive.blog/**',hive_route); pg.route('https://images.hive.blog/**',lambda r:r.abort()); return pg
    def login(pg,u,code=None):
        (pg.click('#hli') if pg.locator('#hli').count() and not pg.locator('#hu').count() else None)
        pg.wait_for_selector('#hu'); pg.fill('#hu',u)
        if code is not None and pg.locator('#hcode').count(): pg.click('details summary'); pg.fill('#hcode',code)
        pg.click('#hl'); pg.wait_for_timeout(1200)
    # 1. a stranger cannot join
    pg=page(); pg.goto(U+'/hive/communities'); pg.wait_for_timeout(800); login(pg,'mallory')
    print('DBG',pg.text_content('#hmsg') if pg.locator('#hmsg').count() else 'nomsg', pg.errs); ok('invite-only' in pg.text_content('#hmsg') and not pg.evaluate("localStorage.getItem('hc_hive_tok')"),'stranger blocked')
    # 2. founder logs in, makes invite
    pg=page(); pg.goto(U+'/hive/communities'); pg.wait_for_timeout(800); login(pg,'honeycomb-app')
    ok(pg.evaluate("localStorage.getItem('hc_hive_user')")=='honeycomb-app','founder login (real signature check)')
    pg.goto(U+'/hive/invites'); pg.wait_for_selector('#inew'); pg.click('#inew'); pg.wait_for_selector('[data-cp]'); link=pg.get_attribute('.hrow input','value'); ok('/hive/join/' in link,'invite link created '+link)
    # 3. alice joins with link
    pa=page(); pa.goto(link); pa.wait_for_selector('#jl'); ok('@honeycomb-app invited you' in pa.text_content('.joincard'),'join page shows inviter'); pa.click('#jl'); login(pa,'alice')
    me=json.loads(pa.evaluate("localStorage.getItem('hc_hive_me')") or '{}'); ok(me.get('inviter')=='honeycomb-app','alice joined via invite')
    # 4. link is single-use
    pb=page(); pb.goto(link); pb.wait_for_timeout(1000); ok('already used' in pb.text_content('#view'),'invite single-use')
    # 5. wrong signature (mallory signs pretending to be bob) rejected by server
    import urllib.request
    n=json.loads(urllib.request.urlopen(urllib.request.Request(U+'/api/hive/challenge',data=b'{}',headers={'Content-Type':'application/json'})).read())['nonce']
    sig=json.loads(urllib.request.urlopen(urllib.request.Request('http://localhost:4998/sign',data=json.dumps({'user':'mallory','msg':f'Log in to Honeycomb as @honeycomb-app ({n})'}).encode())).read())['result']
    try: urllib.request.urlopen(urllib.request.Request(U+'/api/hive/login',data=json.dumps({'user':'honeycomb-app','nonce':n,'sig':sig}).encode(),headers={'Content-Type':'application/json'})); ok(False,'forged signature rejected')
    except urllib.error.HTTPError as e: ok(e.code==401,'forged signature rejected')
    # 6. alice invites bob -> bob's post pays alice 10% and app 5%
    pa.goto(U+'/hive/invites'); pa.wait_for_selector('#inew'); pa.click('#inew'); pa.wait_for_selector('[data-cp]'); l2=pa.get_attribute('.hrow input','value')
    pbob=page(); pbob.goto(l2); pbob.wait_for_selector('#jl'); pbob.click('#jl'); login(pbob,'bob')
    pbob.goto(U+'/hive/write'); pbob.wait_for_selector('#eb'); pbob.wait_for_timeout(800); share=pbob.text_content('#eshare'); ok('10% to @alice' in share and '5% to @honeycomb-app' in share,'editor shows split: '+share)
    pbob.fill('#et','Bob post'); pbob.fill('#eb','hello hive'); pbob.fill('#eg','intro'); pbob.click('#epub'); pbob.wait_for_timeout(800)
    pc=[c for c in pbob.evaluate('window.__kc') if c[0]=='requestPost']; o=json.loads(pc[0][1][7]) if pc else {}
    b=o.get('extensions',[[0,{}]])[0][1].get('beneficiaries',[]) if o.get('extensions') else []
    ok(b==[{'account':'alice','weight':1000},{'account':'honeycomb-app','weight':500}],'post beneficiaries sorted 10%+5%: '+str(b))
    # 7. alice sees bob in her invites
    pa.goto(U+'/hive/invites'); pa.wait_for_timeout(1500); ok('@bob' in pa.text_content('#il'),'inviter sees invited member')
    r=pa.evaluate("fetch('/api/register',{method:'POST',headers:{'Content-Type':'application/json','X-Hive-Token':localStorage.getItem('hc_hive_tok')},body:JSON.stringify({name:'alicesb',password:'secret123'})}).then(r=>r.status)")
    ok(r==200,'member can open a sandbox account ('+str(r)+')')
    r=pb.evaluate("fetch('/api/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'strangersb',password:'secret123'})}).then(r=>r.status)")
    ok(r==403,'non-member cannot open a sandbox account ('+str(r)+')')
    ok(not (pg.errs+pa.errs+pbob.errs),'no page errors '+str((pg.errs+pa.errs+pbob.errs)[:2]))
    br.close()
