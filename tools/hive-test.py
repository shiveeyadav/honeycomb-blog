# Server: DATA_DIR=/tmp/hc PORT=3955 SEED_DEMO=1 HIVE_API=http://localhost:4998 node server.js, plus node tools/hive-mock-node.js
from playwright.sync_api import sync_playwright
import json, datetime
_now=datetime.datetime.utcnow(); _iso=lambda d: (_now+datetime.timedelta(days=d)).strftime('%Y-%m-%dT%H:%M:%S')
U='http://localhost:3955'
ok=lambda c,m: print(('PASS ' if c else 'FAIL ')+m)
post=lambda a,pl,title,depth=0,**k: {'author':a,'permlink':pl,'title':title,'body':k.get('body','Hello **world** <center><img src="https://example.com/a.jpg"></center> <script>alert(1)</script> @bob #travel'),'created':_iso(-1),'depth':depth,'children':1,'author_reputation':61.2,'payout':1.5,'pending_payout_value':'1.500 HBD','is_paidout':False,'payout_at':_iso(6),'json_metadata':{'tags':['travel','photo'],'image':['https://example.com/a.jpg'],'app':'peakd/1'},'stats':{'total_votes':3,'hide':False},'active_votes':[{'voter':'zed','rshares':100}],'community':'hive-174578','community_title':'OCD','beneficiaries':[],'replies':k.get('replies',[]),'parent_author':k.get('pa',''),'parent_permlink':k.get('pp','travel'),'category':'travel','max_accepted_payout':'1000000.000 HBD','author_payout_value':'0.000 HBD','curator_payout_value':'0.000 HBD','url':f'/travel/@{a}/{pl}'}
P1=post('alice','my-trip','My trip to Goa',replies=['bob/re-alice-1']); C1=post('bob','re-alice-1','',depth=1,body='Nice post!',pa='alice',pp='my-trip')
acc={'name':'tester','balance':'12.345 HIVE','hbd_balance':'3.000 HBD','savings_balance':'0.000 HIVE','savings_hbd_balance':'10.000 HBD','vesting_shares':'200000.000000 VESTS','delegated_vesting_shares':'0.000000 VESTS','received_vesting_shares':'0.000000 VESTS','vesting_withdraw_rate':'0.000000 VESTS','next_vesting_withdrawal':'1969-12-31T23:59:59','voting_manabar':{'current_mana':'150000000000','last_update_time':1797490000},'reward_hive_balance':'0.000 HIVE','reward_hbd_balance':'0.120 HBD','reward_vesting_hive':'0.500 HIVE','reward_vesting_balance':'800.000000 VESTS','witness_votes':['gtg']}
FIX={'bridge.get_ranked_posts':[P1,post('carol','food','Street food')],'bridge.get_account_posts':[P1],'condenser_api.get_trending_tags':[{'name':'travel'},{'name':'hive-1'}],
 'bridge.get_discussion':{'alice/my-trip':P1,'bob/re-alice-1':C1},'bridge.get_post':P1,
 'bridge.get_profile':{'name':'tester','created':'2020-01-01T00:00:00','post_count':12,'reputation':55,'stats':{'followers':10,'following':5},'metadata':{'profile':{'name':'Test User','about':'hi','location':'Delhi'}},'context':{'followed':False}},
 'condenser_api.get_accounts':[acc],'condenser_api.get_dynamic_global_properties':{'total_vesting_fund_hive':'180000000.000 HIVE','total_vesting_shares':'330000000000.000000 VESTS'},
 'condenser_api.get_account_history':[[1,{'timestamp':'2026-12-15T10:00:00','op':['transfer',{'from':'alice','to':'tester','amount':'1.000 HIVE','memo':'thanks'}]}]],
 'bridge.list_communities':[{'name':'hive-174578','title':'OCD','about':'curation','subscribers':9000,'num_authors':300,'num_pending':50}],
 'bridge.get_community':{'title':'OCD','about':'curation','subscribers':9000,'num_authors':300,'context':{'subscribed':False}},
 'bridge.account_notifications':[{'msg':'@alice voted on your post ($0.01)','url':'@tester/hello','date':'2026-12-16T09:00:00','type':'vote'}],
 'condenser_api.get_witnesses_by_vote':[{'owner':'gtg','running_version':'1.27.11'},{'owner':'blocktrades','running_version':'1.27.11'}],
 'database_api.list_proposals':{'proposals':[{'id':0,'creator':'hive.fund','permlink':'x','subject':'Return proposal','daily_pay':{'amount':'240000000','precision':3},'end_date':'2029-12-31T00:00:00'}]},
 'bridge.unread_notifications':{'unread':3,'lastread':'2026-12-01T00:00:00'},
 'condenser_api.lookup_accounts':['travelbug','travelfeed'],
 'bridge.list_all_subscriptions':[['hive-174578','OCD','guest','']]}
INIT="""window.__kc=[]; window.hive_keychain={}; ['requestSignBuffer','requestVote','requestPost','requestCustomJson','requestTransfer','requestPowerUp','requestPowerDown','requestDelegation','requestBroadcast','requestWitnessVote','requestUpdateProposalVote'].forEach(n=>window.hive_keychain[n]=(...a)=>{window.__kc.push([n,a.slice(0,-1)]); setTimeout(()=>a[a.length-1]({success:true}),10);});"""
with sync_playwright() as p:
    br=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    for name,vp in [('desk',{'width':1400,'height':900}),('phone',{'width':390,'height':844})]:
        ctx=br.new_context(viewport=vp); ctx.add_init_script(INIT); pg=ctx.new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
        pg.route('**/fonts.g*/**',lambda r:r.abort()); pg.route('https://images.hive.blog/**',lambda r:r.abort()); pg.route('https://example.com/**',lambda r:r.abort())
        def hive(route):
            m=json.loads(route.request.post_data)['method']; route.fulfill(status=200,content_type='application/json',headers={'Access-Control-Allow-Origin':'*'},body=json.dumps({'jsonrpc':'2.0','id':1,'result':FIX.get(m,[])}))
        pg.route('https://api.hive.blog/**',hive); ctx.route('https://translate.google.com/**',lambda r:r.fulfill(status=200,content_type='text/html',body='ok'))
        pg.goto(U+'/'); pg.wait_for_selector('#list .post'); ok('My trip to Goa' in pg.text_content('#list'),name+' home = Hive trending'); pg.screenshot(path=f'/tmp/hv_home_{name}.png')
        pg.evaluate("localStorage.setItem('hc_hive_tok','t');localStorage.setItem('hc_hive_user','tester');localStorage.setItem('hc_hive_me','{}')"); pg.goto(U+'/'); pg.wait_for_selector('#list .post')
        pg.goto(U+'/hive/@alice/my-trip'); pg.wait_for_selector('.article .md'); html=pg.inner_html('.article .md')
        ok('<script' not in html and '<center>' in html and '<img' in html,name+' safe html render'); ok('Nice post!' in pg.text_content('#comments'),name+' comments tree')
        pg.click('.article [data-hv]'); pg.wait_for_selector('#vok'); pg.click('#vok'); pg.wait_for_timeout(500); ok(any(c[0]=='requestVote' for c in pg.evaluate('window.__kc')),name+' vote via keychain')
        pg.click('.article [data-hd]'); pg.wait_for_selector('#vok'); pg.fill('#vw','40'); pg.click('#vok'); pg.wait_for_timeout(500); kc=pg.evaluate('window.__kc'); ok(any(c[0]=='requestVote' and -4000 in c[1] for c in kc),name+' downvote with slider (40%) '+str([c for c in kc if c[0]=='requestVote'])[:200])
        pg.fill('[data-rb="alice/my-trip"] textarea','Great!'); pg.click('[data-rb="alice/my-trip"] button'); pg.wait_for_timeout(400); ok(any(c[0]=='requestPost' and c[1][4]=='alice' for c in pg.evaluate('window.__kc')),name+' reply via keychain')
        pg.click('#hrb'); pg.wait_for_timeout(300); ok(any(c[0]=='requestCustomJson' and 'reblog' in c[1][3] for c in pg.evaluate('window.__kc')),name+' reblog')
        pg.evaluate("()=>{window.__said=[]; speechSynthesis.speak=u=>window.__said.push(u.text)}"); pg.click('#hlis'); pg.wait_for_timeout(200); said=pg.evaluate('window.__said'); ok(len(said)>0 and 'My trip to Goa' in said[0] and pg.text_content('#hlis').startswith('⏹'),name+' listen reads the post aloud')
        with pg.context.expect_page() as np: pg.click('#htr')
        ok('translate.google.com' in np.value.url and 'hive.blog' in np.value.url,name+' translate opens Google Translate'); np.value.close()
        pg.goto(U+'/hive/@alice'); pg.wait_for_selector('#hmute'); pg.on('dialog',lambda d:d.accept()); pg.click('#hmute'); pg.wait_for_timeout(400)
        ok(any(c[0]=='requestCustomJson' and '"ignore"' in c[1][3] for c in pg.evaluate('window.__kc')) and 'Muted' in pg.text_content('#hmute'),name+' mute account on-chain')
        pg.goto(U+'/hive/@alice/payout'); pg.wait_for_selector('.sorts a.on'); ok(pg.text_content('.sorts a.on')=='Payouts',name+' payouts tab')
        pg.goto(U+'/hive/@tester/wallet'); pg.wait_for_selector('.wgrid'); t=pg.text_content('#ptab'); ok('12.345' in t and 'Hive Power' in t and 'Received 1.000 HIVE' in t,name+' wallet'); pg.screenshot(path=f'/tmp/hv_wallet_{name}.png')
        pg.click('#hclaim'); pg.wait_for_timeout(300); ok(any(c[0]=='requestBroadcast' for c in pg.evaluate('window.__kc')),name+' claim rewards')
        pg.click('[data-w="send:HIVE"]'); pg.fill('#wto','alice'); pg.fill('#wamt','1'); pg.click('#wok'); pg.wait_for_timeout(300); ok(any(c[0]=='requestTransfer' and c[1][2]=='1.000' for c in pg.evaluate('window.__kc')),name+' transfer')
        pg.goto(U+'/hive/write'); pg.wait_for_selector('#eb'); pg.fill('#et','Hello Hive'); pg.fill('#eb','First post from Honeycomb'); pg.fill('#eg','intro hive'); pg.select_option('#ec','hive-174578'); pg.click('#epub'); pg.wait_for_timeout(500)
        pc=[c for c in pg.evaluate('window.__kc') if c[0]=='requestPost' and c[1][1]=='Hello Hive']; ok(pc and pc[0][1][3]=='hive-174578' and 'honeycomb' in pc[0][1][5],name+' publish post to community')
        for path,txt in [('/hive/communities','OCD'),('/hive/notifications','voted on your post'),('/hive/witnesses','gtg'),('/hive/proposals','Return proposal'),('/hive/c/hive-174578','OCD'),('/hive/@tester','Test User'),('/hive/search?q=travel','@travelfeed')]:
            pg.goto(U+path); pg.wait_for_timeout(700); ok(txt in pg.text_content('#view'),name+' '+path)
        pg.goto(U+'/hive/@tester'); pg.wait_for_selector('#hedit'); pg.click('#hedit'); pg.fill('#pn','New Name'); pg.click('#ps'); pg.wait_for_timeout(400)
        ub=[c for c in pg.evaluate('window.__kc') if c[0]=='requestBroadcast' and c[1][1][0][0]=='account_update2']; ok(ub and 'New Name' in ub[0][1][1][0][1]['posting_json_metadata'],name+' edit profile on Hive')
        ok(pg.text_content('#hbell b')=='3',name+' unread badge')
        pg.goto(U+'/hive/notifications'); pg.wait_for_selector('#nmark'); pg.click('#nmark'); pg.wait_for_timeout(400); ok(any(c[0]=='requestCustomJson' and 'setLastRead' in c[1][3] for c in pg.evaluate('window.__kc')),name+' mark notifications read')
        pg.goto(U+'/trending'); pg.wait_for_timeout(1500); ok(not pg.evaluate("document.body.classList.contains('onhive')"),name+' sandbox still opens (members-only)')
        ok(not errs,name+' errors '+str(errs[:3]))
    br.close()
