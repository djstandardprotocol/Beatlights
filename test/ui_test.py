# The control pages in a real browser: they draw, they have the right controls for the rig, and the buttons work.
#   python3 -I test/ui_test.py [config-folder]      (no folder: the built-in demo rigs)
import asyncio, json, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
from playwright.async_api import async_playwright
cfg = sys.argv[1] if len(sys.argv) > 1 else None
shots = os.environ.get('SHOTS', '/tmp/bl_shots'); os.makedirs(shots, exist_ok=True)
check = Checker()
s = Server(8121, config=cfg, files={'config.json': json.load(open(cfg + '/config.json'))} if cfg and os.path.exists(cfg + '/config.json') else None).start()

async def painted(page, sel):
    return await page.evaluate("""(sel) => { const c = document.querySelector(sel), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        const seen = new Set(); for (let i = 0; i < d.length; i += 4 * 97) seen.add(d[i] + ',' + d[i + 1] + ',' + d[i + 2]); return seen.size; }""", sel)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        rigs = [r['id'] for r in s.json('/rig.json')['rigs']]
        for rid in rigs:
            s.post('/set', {'rig': rid}); await asyncio.sleep(0.8)
            info = s.json('/rig.json')
            pg = await b.new_page(viewport={'width': 420, 'height': 900})
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
            await pg.goto(s.url); await pg.wait_for_function("document.getElementById('status') && document.getElementById('status').textContent !== 'Waiting for the Pi.'", timeout=8000)
            await pg.wait_for_timeout(1500)
            check(f'[{rid}] no page errors', not errs, errs[:3])
            check(f'[{rid}] title shows the rig name', (await pg.inner_text('#rigname')) == info['name'])
            main_canvas = '#room' if info['show'] == 'rows' else '#booth'
            check(f'[{rid}] preview is drawn (not blank)', await painted(pg, main_canvas) > 8, await painted(pg, main_canvas))
            check(f'[{rid}] DMX scope is drawn', await painted(pg, '#scope') > 3)
            text = await pg.inner_text('body')
            check(f'[{rid}] no NaN or undefined on the page', 'NaN' not in text and 'undefined' not in text)
            kinds = {f['kind'] for f in info['fixtures']}
            has = lambda sel: pg.locator(sel).count()
            check(f'[{rid}] head controls match the rig', (await has('#panrange') > 0) == ('head' in kinds))
            check(f'[{rid}] tilt controls only when a head can tilt', (await has('#tiltrange') > 0) == any(f['def'].get('map', {}).get('tilt') for f in info['fixtures'] if f['kind'] == 'head'))
            check(f'[{rid}] beam bar controls match the rig', (await has('#movespiders') > 0) == ('beams' in kinds))
            check(f'[{rid}] smoothness sliders only for the rows show', (await has('#smooth') > 0) == (info['show'] == 'rows'))
            nbars = sum(1 for f in info['fixtures'] if f['kind'] == 'bar')
            check(f'[{rid}] one flip button per bar', (await has('#flips button')) == (nbars if nbars > 1 else 0))
            check(f'[{rid}] rig picker lists every rig', (await has('#rigs button')) == (len(rigs) if len(rigs) > 1 else 0))
            await pg.screenshot(path=f'{shots}/{rid}.png', full_page=True)

            # controls reach the server
            await pg.click('#effects button:has-text("Pulse")'); await pg.fill('#brightness', '35'); await pg.dispatch_event('#brightness', 'input')
            await pg.click('#palettes button:has-text("Ice")'); await pg.click('#allowstrobe'); await asyncio.sleep(0.6)
            st = s.stream_once()['settings']
            check(f'[{rid}] effect, brightness, color, strobe switch reach the server', st['effect'] == 'Pulse' and abs(st['brightness'] - 0.35) < 0.01 and st['palette'] == 'Ice' and st['allowStrobe'] is False, st)
            check(f'[{rid}] strobe buttons grey out when strobes are off', await pg.locator('#strobe').is_disabled())
            await pg.click('#allowstrobe')
            if await has('#flips button'):
                await pg.click('#flips button >> nth=1'); await asyncio.sleep(0.5)
                check(f'[{rid}] flip button flips that bar', s.stream_once()['settings']['flip'][1] is True)
                await pg.click('#flips button >> nth=1')
            if await has('#revpan'):
                await pg.click('#revpan'); await asyncio.sleep(0.4)
                check(f'[{rid}] reverse pan reaches the server', s.stream_once()['settings']['reverseHeadPan'] is True)
                await pg.click('#revpan')
            # banners: pull the audio, then the DMX box
            open('/tmp/fake_nomixer', 'w').close(); await pg.wait_for_function("document.getElementById('alert').textContent.toLowerCase().includes('audio input')", timeout=12000)
            check(f'[{rid}] banner when the audio input is gone', 'audio input' in (await pg.inner_text('#alert')).lower())
            os.remove('/tmp/fake_nomixer')
            # two-tap rig switch
            if len(rigs) > 1:
                other = [r for r in rigs if r != rid][0]
                btn = pg.locator(f'#rigs button[data-rig="{other}"]')
                await btn.click(); check(f'[{rid}] first tap only arms the switch', (await btn.inner_text()) == 'Tap again to switch' and s.json('/rig.json')['id'] == rid)
                await btn.click(); await asyncio.sleep(1.5)
                check(f'[{rid}] second tap switches the rig and the page follows', s.json('/rig.json')['id'] == other)
                await pg.wait_for_function(f"document.getElementById('rigname').textContent === {json.dumps(RIGNAMES[other])}", timeout=8000)
                s.post('/set', {'rig': rid}); await asyncio.sleep(0.8)
            # shutdown button two-tap (sudo is faked to refuse, so it should say so)
            pw = pg.locator('#poweroff'); await pw.click(); await pw.click(); await asyncio.sleep(0.6)
            check(f'[{rid}] shutdown says when it is not set up', 'not set up' in (await pg.inner_text('#powernote')).lower())
            await pg.close()

        # fixture test page and the guided run
        pg = await b.new_page(viewport={'width': 420, 'height': 900}); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(s.url + '/test'); await pg.wait_for_selector('.card', timeout=5000)
        check('test page lists a card for each fixture', await pg.locator('.card').count() == len(s.json('/rig.json')['fixtures']))
        first = pg.locator('.card').first.locator('button').first
        await first.click(); await asyncio.sleep(0.4)
        check('tapping a test button pauses the show', s.json('/test.json')['active'] is True)
        await pg.select_option('#hold', '2'); await pg.click('#start'); await asyncio.sleep(2.6)
        check('guided run advances by itself', 'Step 2' in (await pg.inner_text('#run')) or 'step 2' in (await pg.inner_text('#run')).lower(), (await pg.inner_text('#run'))[:120])
        await pg.click('#stop'); await asyncio.sleep(0.5)
        await pg.click('#back'); await asyncio.sleep(0.6)
        check('Back to show hands the lights back', s.json('/test.json')['active'] is False and pg.url.rstrip('/') == s.url)
        check('test page has no errors', not errs, errs[:2])
        await b.close()

RIGNAMES = {r['id']: r['name'] for r in s.json('/rig.json')['rigs']}
try: asyncio.run(main())
finally: s.stop()
check.done()
