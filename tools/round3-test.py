from playwright.sync_api import sync_playwright
import json, urllib.request, random
U='http://localhost:3955'
def req(p,b=None,tok=None):
    r=urllib.request.Request(U+'/api/'+p,data=json.dumps(b).encode() if b is not None else None,headers={'Content-Type':'application/json',**({'Authorization':'Bearer '+tok} if tok else {})},method='POST' if b is not None else 'GET')
    try: return json.loads(urllib.request.urlopen(r).read())
    except urllib.error.HTTPError as e: return {'status':e.code,**json.loads(e.read())}
ok=lambda c,m: print(('PASS ' if c else 'FAIL ')+m)
n='qa-'+str(random.randint(1000,9999)); tok=req('register',{'name':n,'password':'secret123'})['token']
po=req('post',{'title':'Best season?','body':'Tell me','tags':'poll','poll':{'q':'Which season?','options':['Summer','Winter','Rain'],'days':3}},tok)
ok(po.get('post',{}).get('poll',{}).get('options')==['Summer','Winter','Rain'],'poll created')
ok(req('post',{'title':'Bad poll','body':'x','poll':{'q':'?','options':['one']}},tok).get('status')==400,'1-option poll refused')
v=req(f"post/{po['post']['id']}/poll",{'choice':1},tok); ok(v['post']['poll']['counts']==[0,1,0] and v['post']['poll']['mine']==1,'vote counted')
v=req(f"post/{po['post']['id']}/poll",{'choice':2},tok); ok(v['post']['poll']['counts']==[0,0,1],'vote can change')
ok(len(req('users/suggest?q='+n[:4])['users'])>=1,'mention suggest')
d=req('discover'); ok(len(d['tags'])>0 and 'authors' in d,'discover data')
with sync_playwright() as p:
    br=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    for name,vp in [('desk',{'width':1400,'height':900}),('phone',{'width':390,'height':844})]:
        pg=br.new_page(viewport=vp); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e))); pg.route('**/fonts.g*/**',lambda r:r.abort())
        pg.goto(U); pg.evaluate(f"localStorage.setItem('hc_token','{tok}')")
        pg.goto(U+'/@'+n+'/'+po['post']['permlink']); pg.wait_for_selector('#poll'); ok('%' in pg.text_content('#poll'),name+' poll shows results')
        pg.goto(U+'/discover'); pg.wait_for_selector('#dsc .card'); pg.screenshot(path=f'/tmp/hc_disc_{name}.png'); ok('Trending tags' in pg.text_content('#dsc'),name+' discover page')
        pg.goto(U+'/write'); pg.wait_for_selector('#eb'); pg.click('#eb'); pg.keyboard.type('hi @'+n[:4]); pg.wait_for_selector('#mentionbox [data-u]',timeout=5000); pg.click('#mentionbox [data-u]'); ok('@'+n in pg.input_value('#eb'),name+' mention inserted')
        pg.click('#pollbox summary'); pg.fill('#pq','Tea or coffee?'); pg.fill('.popt >> nth=0','Tea'); pg.fill('.popt >> nth=1','Coffee'); pg.fill('#et','UI poll '+name); pg.click('#epub'); pg.wait_for_selector('#poll',timeout=8000); ok('Tea or coffee' in pg.text_content('#poll'),name+' poll via editor')
        ok(not errs,name+' errors '+str(errs[:3]))
    br.close()
