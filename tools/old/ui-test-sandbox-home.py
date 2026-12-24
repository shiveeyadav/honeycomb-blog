# OLD: written when the home page was the sandbox feed. Replaced by hive-test.py, new-features-test.py and round3-test.py.
# python3 tools/ui-test.py  (server on :3956 with SEED_DEMO=1)
from playwright.sync_api import sync_playwright
import time
U='http://localhost:3956'
with sync_playwright() as p:
    br=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    for name,vp in [('desk',{'width':1360,'height':900}),('phone',{'width':390,'height':844})]:
        pg=br.new_page(viewport=vp); errs=[]
        pg.on('pageerror',lambda e:errs.append(str(e))); pg.route('**/fonts.g*/**',lambda r:r.abort())
        pg.goto(U); pg.wait_for_selector('.post'); pg.screenshot(path=f'/tmp/hc_{name}_home.png')
        pg.goto(U+'/login'); pg.fill('#ad','Ui '+name); pg.fill('#au','ui-'+name); pg.fill('#ap','password1'); pg.click('#rg'); pg.wait_for_selector('.crow')
        pg.click('[data-sub] >> nth=0'); pg.wait_for_timeout(400)
        pg.goto(U+'/trending'); pg.wait_for_selector('.post'); pg.click('.post .body >> nth=0'); pg.wait_for_selector('.article .md')
        pg.click('.pfoot [data-up]'); pg.wait_for_selector('.pop'); pg.fill('#wr','60'); pg.click('#wgo'); pg.wait_for_timeout(700)
        pg.fill('#rf-'+pg.get_attribute('.pfoot','data-card')+' textarea','Lovely photo from '+name); pg.click('.reply .btn.go'); pg.wait_for_selector('.cmt')
        pg.click('.cmt [data-reply]'); pg.wait_for_selector('.cmt .reply textarea'); pg.fill('.cmt .reply textarea','a nested reply'); pg.click('.cmt .reply .btn.go'); pg.wait_for_timeout(900)
        pg.screenshot(path=f'/tmp/hc_{name}_post.png', full_page=True); print(name,'comments',pg.locator('.cmt').count(),'myvote on',pg.locator('.pfoot .vote.up.on').count())
        pg.click('[data-pay] >> nth=0'); pg.wait_for_selector('.voters'); pg.keyboard.press('Escape')
        pg.goto(U+'/write'); pg.fill('#et','My '+name+' post'); pg.fill('#eb','Hello **world**\n\n- one\n- two\n\n> quote'); pg.fill('#eg','hello test'); pg.wait_for_timeout(300)
        pg.screenshot(path=f'/tmp/hc_{name}_write.png', full_page=True); pg.click('#epub'); pg.wait_for_selector('.article h1')
        pg.goto(U+'/@ui-'+name); pg.wait_for_selector('.phead'); pg.screenshot(path=f'/tmp/hc_{name}_profile.png')
        pg.goto(U+'/@ui-'+name+'/wallet'); pg.wait_for_selector('.wallet'); pg.click('[data-w="powerdown"]'); pg.fill('#wa','13'); pg.click('#wok'); pg.wait_for_timeout(700); pg.screenshot(path=f'/tmp/hc_{name}_wallet.png', full_page=True)
        pg.goto(U+'/c/hc-100001'); pg.wait_for_selector('.chead'); pg.screenshot(path=f'/tmp/hc_{name}_comm.png')
        pg.goto(U+'/witnesses'); pg.wait_for_selector('table'); pg.click('[data-wv] >> nth=0'); pg.wait_for_timeout(500)
        pg.goto(U+'/proposals'); pg.wait_for_selector('.prop'); pg.screenshot(path=f'/tmp/hc_{name}_props.png')
        pg.goto(U+'/trending'); pg.wait_for_selector('.post'); pg.click('.sorts a:has-text("Promoted")'); pg.wait_for_timeout(500)
        pg.goto(U+'/@ui-'+name+'/communities'); pg.wait_for_selector('.crow')
        pg.goto(U+'/notifications'); pg.wait_for_selector('h1')
        pg.goto(U+'/search?q=noodles'); pg.wait_for_selector('#sl .post')
        print(name,'errors',errs)
    br.close()
