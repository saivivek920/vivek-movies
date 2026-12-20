import sys, json, asyncio
from playwright.sync_api import sync_playwright

SITE = sys.argv[1] if len(sys.argv)>1 else 'https://vivekott-8d2m.web.zaka.live'
targets = sys.argv[2:] or ['movie/1402181','movie/1623160']

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/local/bin/chromium', args=['--autoplay-policy=no-user-gesture-required'])
    ctx = b.new_context(viewport={'width':1366,'height':820})
    page = ctx.new_page()
    logs=[]
    page.on('console', lambda m: logs.append(f"{m.type}: {m.text[:160]}"))
    page.on('requestfailed', lambda r: logs.append(f"REQFAIL {r.url[:120]} {r.failure}"))
    for t in targets:
        page.goto(f"{SITE}/#/watch/{t}", wait_until='domcontentloaded', timeout=60000)
        page.wait_for_selector('video', timeout=45000)
        page.wait_for_timeout(6000)
        info = page.evaluate("""() => {
          const v=document.querySelector('video');
          return {rs: v?v.readyState:-1, w: v?v.videoWidth:0, t: v?v.currentTime:0, dur: v?v.duration:0,
                  src: v?v.currentSrc.slice(0,90):'', err: v&&v.error?v.error.code:0,
                  text: document.body.innerText.slice(0,400),
                  selects: Array.from(document.querySelectorAll('select')).map(s=>Array.from(s.options).map(o=>o.textContent))};
        }""")
        print('==', t, json.dumps(info, ensure_ascii=False)[:900])
        # try play
        page.evaluate("()=>{const v=document.querySelector('video'); if(v) v.play().catch(e=>console.log('playerr',e.message))}")
        page.wait_for_timeout(4000)
        info2 = page.evaluate("()=>{const v=document.querySelector('video'); return {t:v?v.currentTime:0, paused:v?v.paused:true, rs:v?v.readyState:-1}}")
        print('  after play:', info2)
    print('LOGS:', json.dumps(logs[-25:], ensure_ascii=False)[:2000])
    b.close()
