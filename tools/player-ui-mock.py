import json
import sys
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:4178'
TEST_MEDIA = f'{BASE}/test.mp4'
DETAIL = {
    'id': 1402181,
    'title': 'Pushpa: The Test',
    'overview': 'Offline mock detail used to exercise the player UI.',
    'release_date': '2024-12-05',
    'runtime': 132,
    'vote_average': 7.6,
    'poster_path': None,
    'backdrop_path': None,
    'genres': [{'id': 28, 'name': 'Action'}],
    'recommendations': {'results': []},
    'similar': {'results': []},
}


def sources(label_suffix):
    tracks = [{'label': 'English', 'lang': 'en', 'url': f'{BASE}/subs.vtt'}]
    return {
        'sources': [
            {
                'id': f'telugu-1080-{label_suffix}',
                'label': 'Movie - Telugu',
                'quality': '1080p',
                'type': 'mp4',
                'url': f'{TEST_MEDIA}?q=1080&l=te{label_suffix}',
                'mirrors': [],
                'tracks': tracks,
                'verified': True,
                'latencyMs': 120,
            },
            {
                'id': f'telugu-720-{label_suffix}',
                'label': 'Movie - Telugu',
                'quality': '720p',
                'type': 'mp4',
                'url': f'{TEST_MEDIA}?q=720&l=te{label_suffix}',
                'mirrors': [],
                'tracks': tracks,
                'verified': True,
                'latencyMs': 140,
            },
            {
                'id': f'hindi-720-{label_suffix}',
                'label': 'Movie - Hindi',
                'quality': '720p',
                'type': 'mp4',
                'url': f'{TEST_MEDIA}?q=720&l=hi{label_suffix}',
                'mirrors': [],
                'tracks': tracks,
                'verified': True,
                'latencyMs': 150,
            },
        ]
    }


def setup_mocks(page):
    def handle(route):
        url = route.request.url
        if 'api.themoviedb.org' in url:
            return route.fulfill(status=200, content_type='application/json', body=json.dumps(DETAIL))
        if '/api2/' in url:
            return route.fulfill(status=200, content_type='application/json', body=json.dumps(sources('a')))
        if '/api3/' in url:
            return route.fulfill(status=200, content_type='application/json', body=json.dumps({'sources': []}))
        if 'image.tmdb.org' in url:
            return route.abort()
        return route.continue_()

    page.route('**/*', handle)


def panel_options(page):
    return page.evaluate(
        """() => Array.from(document.querySelectorAll('.nf-option')).map((o) => o.innerText.replace(/\\n/g, ' | '))"""
    )


with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path='/usr/local/bin/chromium',
        args=['--autoplay-policy=no-user-gesture-required'],
    )
    ctx = browser.new_context(viewport={'width': 1366, 'height': 850})
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append('PAGEERR ' + str(e)[:200]))
    setup_mocks(page)

    page.goto(f'{BASE}/#/watch/movie/1402181', wait_until='domcontentloaded', timeout=60000)
    page.wait_for_selector('video', timeout=30000)
    page.wait_for_function(
        """() => {
          const v = document.querySelector('video');
          return v && v.readyState >= 2 && v.videoWidth > 0;
        }""",
        timeout=30000,
    )
    page.wait_for_timeout(1200)

    st = page.evaluate(
        """() => {
          const v = document.querySelector('video');
          return {
            title: (document.querySelector('.nf-title') || {}).textContent || '',
            sub: (document.querySelector('.nf-subtitle') || {}).textContent || '',
            center: document.querySelectorAll('.nf-center .nf-big').length,
            bottom: document.querySelectorAll('.nf-ctl').length,
            controlsVisible: document.querySelector('.nf-center').classList.contains('is-on'),
            videoH: v.videoHeight,
            playing: !v.paused,
            time: Math.round(v.currentTime * 10) / 10,
          };
        }"""
    )
    print('LOAD', json.dumps(st, ensure_ascii=False))
    page.screenshot(path='/tmp/vm-player-desktop.png')

    # Ensure playing
    if not st['playing']:
        page.locator('.nf-big-main').click()
        page.wait_for_timeout(1500)
    page.wait_for_timeout(1200)

    # Audio panel
    page.locator('button[aria-label="Audio and subtitles"]').click()
    page.wait_for_timeout(350)
    tabs = page.evaluate(
        """() => Array.from(document.querySelectorAll('.nf-tab')).map((t) => t.innerText.trim())"""
    )
    print('AUDIO_TABS', json.dumps(tabs, ensure_ascii=False))
    print('AUDIO_OPTIONS', json.dumps(panel_options(page), ensure_ascii=False))
    page.screenshot(path='/tmp/vm-player-audio.png')

    if any('Quality' in t for t in tabs):
        page.locator('.nf-tab', has_text='Quality').click()
        page.wait_for_timeout(300)
        print('QUALITY_OPTIONS', json.dumps(panel_options(page), ensure_ascii=False))
        page.screenshot(path='/tmp/vm-player-quality.png')

    page.locator('.nf-tab', has_text='Subtitles').click()
    page.wait_for_timeout(250)
    print('SUBS_OPTIONS', json.dumps(panel_options(page), ensure_ascii=False))
    page.locator('.nf-x').click()
    page.wait_for_timeout(200)

    # Brightness
    page.locator('button[aria-label="Brightness"]').click()
    page.wait_for_timeout(250)
    page.locator('input[aria-label="Brightness level"]').fill('1.3')
    page.wait_for_timeout(350)
    bright = page.evaluate(
        """() => ({
          filter: document.querySelector('video').style.filter,
          label: document.querySelector('.nf-panel-sm') ? document.querySelector('.nf-panel-sm').innerText.replace(/\\n/g, ' ') : '',
        })"""
    )
    print('BRIGHTNESS', json.dumps(bright, ensure_ascii=False))
    page.screenshot(path='/tmp/vm-player-brightness.png')
    page.locator('.nf-reset').click()
    page.wait_for_timeout(200)

    # Fit toggle
    fit_before = page.evaluate("() => document.querySelector('video').style.objectFit")
    page.locator('button[aria-label="Fill the screen"]').click()
    page.wait_for_timeout(300)
    fit_after = page.evaluate("() => document.querySelector('video').style.objectFit")
    print('FIT', json.dumps({'before': fit_before, 'after': fit_after}))
    page.locator('button[aria-label="Fit to screen"]').click()
    page.wait_for_timeout(200)

    # Speed panel
    page.locator('button[aria-label="Playback speed"]').click()
    page.wait_for_timeout(250)
    print('SPEED_OPTIONS', json.dumps(panel_options(page), ensure_ascii=False))
    page.locator('.nf-x').click()
    page.wait_for_timeout(200)

    # Seek via double click right side + check flash/time moves
    before = page.evaluate("() => document.querySelector('video').currentTime")
    box = page.locator('video').bounding_box()
    page.mouse.dblclick(box['x'] + box['width'] * 0.85, box['y'] + box['height'] * 0.5)
    page.wait_for_timeout(600)
    after = page.evaluate("() => document.querySelector('video').currentTime")
    print('SEEK', json.dumps({'before': round(before, 1), 'after': round(after, 1)}))

    # Pause after seek to keep a stable frame for the desktop screenshot
    page.locator('.nf-big-main').click()
    page.wait_for_timeout(300)

    # Mobile
    mobile_ctx = browser.new_context(viewport={'width': 390, 'height': 844})
    mob = mobile_ctx.new_page()
    setup_mocks(mob)
    mob.goto(f'{BASE}/#/watch/movie/1402181', wait_until='domcontentloaded', timeout=60000)
    mob.wait_for_selector('video', timeout=30000)
    mob.wait_for_timeout(2500)
    mob.evaluate("() => window.dispatchEvent(new MouseEvent('mousemove', { clientX: 200, clientY: 300 }))")
    mob.wait_for_timeout(500)
    metrics = mob.evaluate(
        """() => {
          const row = document.querySelector('.nf-row');
          const shell = document.querySelector('.nf-shell');
          return {
            overflowX: document.documentElement.scrollWidth - window.innerWidth,
            row: row ? Math.round(row.getBoundingClientRect().width) : 0,
            shell: shell ? Math.round(shell.getBoundingClientRect().width) : 0,
            controls: document.querySelectorAll('.nf-ctl').length,
            visibleControls: Array.from(document.querySelectorAll('.nf-ctl')).filter((b) => b.offsetParent !== null).length,
          };
        }"""
    )
    print('MOBILE', json.dumps(metrics))
    mob.locator('button[aria-label="Audio and subtitles"]').click()
    mob.wait_for_timeout(350)
    mob.screenshot(path='/tmp/vm-player-mobile-panel.png')
    mob.locator('.nf-x').click()
    mob.wait_for_timeout(200)
    mob.screenshot(path='/tmp/vm-player-mobile.png')

    print('ERRORS', json.dumps(errors[-8:], ensure_ascii=False))
    browser.close()
