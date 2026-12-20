import json
import sys
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:4178'
TITLE = sys.argv[2] if len(sys.argv) > 2 else 'movie/1402181'

with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path='/usr/local/bin/chromium',
        args=['--autoplay-policy=no-user-gesture-required'],
    )
    ctx = browser.new_context(viewport={'width': 1366, 'height': 820})
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)[:200]))
    page.on('console', lambda m: errors.append(m.text[:200]) if m.type == 'error' else None)

    page.goto(f'{BASE}/#/watch/{TITLE}', wait_until='domcontentloaded', timeout=60000)
    page.wait_for_selector('video', timeout=45000)
    page.wait_for_function(
        """() => {
          const v = document.querySelector('video');
          return v && v.readyState >= 2 && v.videoWidth > 0;
        }""",
        timeout=60000,
    )
    page.wait_for_timeout(1200)

    state = page.evaluate(
        """() => {
          const v = document.querySelector('video');
          return {
            playing: v ? !v.paused : false,
            width: v ? v.videoWidth : 0,
            height: v ? v.videoHeight : 0,
            topTitle: document.querySelector('.nf-title') ? document.querySelector('.nf-title').textContent : '',
            centerButtons: document.querySelectorAll('.nf-center .nf-big').length,
            bottomButtons: document.querySelectorAll('.nf-ctl').length,
          };
        }"""
    )
    print('load', json.dumps(state, ensure_ascii=False))
    page.screenshot(path='/tmp/vm-player-desktop.png')

    # Audio & subtitles panel
    page.locator('button[aria-label="Audio and subtitles"]').click()
    page.wait_for_timeout(400)
    tabs = page.evaluate(
        """() => Array.from(document.querySelectorAll('.nf-tab')).map((t) => t.textContent.trim())"""
    )
    options = page.evaluate(
        """() => Array.from(document.querySelectorAll('.nf-option')).map((o) => o.innerText.replace(/\\n/g, ' | '))"""
    )
    print('audio panel', json.dumps({'tabs': tabs, 'options': options[:8]}, ensure_ascii=False))
    page.screenshot(path='/tmp/vm-player-audio.png')

    if 'Quality' in tabs:
        page.locator('.nf-tab', has_text='Quality').click()
        page.wait_for_timeout(300)
        q_opts = page.evaluate(
            """() => Array.from(document.querySelectorAll('.nf-option')).map((o) => o.innerText.replace(/\\n/g, ' | '))"""
        )
        print('quality panel', json.dumps(q_opts, ensure_ascii=False))
        page.screenshot(path='/tmp/vm-player-quality.png')

    page.locator('.nf-x').click()
    page.wait_for_timeout(250)

    # Subtitles tab
    page.locator('button[aria-label="Audio and subtitles"]').click()
    page.wait_for_timeout(200)
    page.locator('.nf-tab', has_text='Subtitles').click()
    page.wait_for_timeout(300)
    sub_opts = page.evaluate(
        """() => Array.from(document.querySelectorAll('.nf-option')).map((o) => o.innerText.replace(/\\n/g, ' | '))"""
    )
    print('subs panel', json.dumps(sub_opts[:6], ensure_ascii=False))
    page.locator('.nf-x').click()

    # Brightness
    page.locator('button[aria-label="Brightness"]').click()
    page.wait_for_timeout(300)
    page.locator('input[aria-label="Brightness level"]').fill('1.3')
    page.wait_for_timeout(400)
    bright = page.evaluate(
        """() => {
          const v = document.querySelector('video');
          return { filter: v.style.filter, label: document.querySelector('.nf-panel-sm') ? document.querySelector('.nf-panel-sm').innerText.replace(/\\n/g, ' ') : '' };
        }"""
    )
    print('brightness', json.dumps(bright, ensure_ascii=False))
    page.screenshot(path='/tmp/vm-player-brightness.png')
    page.locator('.nf-reset').click()
    page.wait_for_timeout(200)

    # Fit to screen toggle
    fit_before = page.evaluate("() => document.querySelector('video').style.objectFit")
    page.locator('button[aria-label="Fill the screen"]').click()
    page.wait_for_timeout(300)
    fit_after = page.evaluate("() => document.querySelector('video').style.objectFit")
    print('fit', json.dumps({'before': fit_before, 'after': fit_after}))
    page.locator('button[aria-label="Fit to screen"]').click()
    page.wait_for_timeout(200)

    # Speed panel
    page.locator('button[aria-label="Playback speed"]').click()
    page.wait_for_timeout(250)
    speeds = page.evaluate(
        """() => Array.from(document.querySelectorAll('.nf-option')).map((o) => o.innerText.replace(/\\n/g, ' | '))"""
    )
    print('speed panel', json.dumps(speeds, ensure_ascii=False))
    page.locator('.nf-x').click()

    # Mobile layout check
    mob = ctx.new_page()
    mob.set_viewport_size({'width': 390, 'height': 844})
    mob.goto(f'{BASE}/#/watch/{TITLE}', wait_until='domcontentloaded', timeout=60000)
    mob.wait_for_selector('video', timeout=45000)
    mob.wait_for_timeout(2500)
    mob.evaluate("() => window.dispatchEvent(new MouseEvent('mousemove', { clientX: 200, clientY: 300 }))")
    mob.wait_for_timeout(400)
    mobile_metrics = mob.evaluate(
        """() => {
          const row = document.querySelector('.nf-row');
          const shell = document.querySelector('.nf-shell');
          return {
            overflowX: document.documentElement.scrollWidth - window.innerWidth,
            rowWidth: row ? Math.round(row.getBoundingClientRect().width) : 0,
            shellWidth: shell ? Math.round(shell.getBoundingClientRect().width) : 0,
            controls: document.querySelectorAll('.nf-ctl').length,
          };
        }"""
    )
    print('mobile', json.dumps(mobile_metrics))
    mob.screenshot(path='/tmp/vm-player-mobile.png')

    print('errors', json.dumps(errors[-10:], ensure_ascii=False))
    browser.close()
