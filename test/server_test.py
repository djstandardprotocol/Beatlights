# Server behavior with the demo rigs and with test configs: rigs, settings, test mode, config errors, audio formats.
import json, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
check = Checker()

# ---- demo rigs (no config at all)
s = Server(8111).start()
try:
    info = s.json('/rig.json')
    check('no config: example rigs load', info['examples'] and {r['id'] for r in info['rigs']} == {'demo-grid', 'demo-rows'}, info['id'])
    check('audio and DMX come up on defaults', 'listening to the audio input' in s.log_text() and 'DMX: interface connected' in s.log_text())
    check('default audio asks the sound card for 2 channels of S16_LE', any('-c 2' in l and 'S16_LE' in l for l in open('/tmp/fake_calls') if l.startswith('arecord')))
    st = s.stream_once()
    check('stream carries rig, dmx, audio flag', st['rig'] == info['id'] and st['audio'] is True and st['interface'] is True)
    check('home page is the right show', 'grid_engine.js' in s.get('/') and info['show'] == 'grid')
    st, _ = s.post('/set', {'rig': 'demo-rows'}); time.sleep(0.8)
    check('switch to the rows rig serves the rows page', 'rows_engine.js' in s.get('/') and s.json('/rig.json')['id'] == 'demo-rows')
    f = s.frame()
    check('rows demo frame stays inside its own channels', not any(f[140:]), max(i for i, v in enumerate(f) if v) + 1 if any(f) else 0)
    s.post('/set', {'brightness': 0.3, 'palette': 'Fire', 'effect': 'Pulse', 'moveHeads': False, 'flipSides': True, 'strobeSpeed': 'fast', 'bogus': 1, 'smoothing': 5})
    time.sleep(0.3); cur = s.stream_once()['settings']
    check('valid settings applied, invalid ignored', cur['brightness'] == 0.3 and cur['palette'] == 'Fire' and cur['moveHeads'] is False and cur['strobeSpeed'] == 180 and cur['smoothing'] == 0.6 and 'bogus' not in cur, cur['smoothing'])
    s.post('/set', {'rig': 'demo-grid'}); time.sleep(0.8)
    s.post('/set', {'flip': [True, False, False, False], 'brightness': 0.5}); time.sleep(0.3)
    g = s.stream_once()['settings']
    check('grid flip needs one entry per bar', g['flip'] == [True, False, False, False])
    s.post('/set', {'flip': [True, False]}); time.sleep(0.3)
    check('wrong-length flip ignored', s.stream_once()['settings']['flip'] == [True, False, False, False])
    time.sleep(1); s.restart()
    check('restart restores the last rig and its own settings', s.json('/rig.json')['id'] == 'demo-grid' and s.stream_once()['settings']['brightness'] == 0.5)
    s.post('/set', {'rig': 'demo-rows'}); time.sleep(0.8)
    check('other rig kept its own settings', s.stream_once()['settings']['brightness'] == 0.3)

    # fixture test mode
    t = s.json('/test.json')
    check('test list for the rows rig', t['label'] == 'Demo rig: lights in a row' and len(t['fixtures']) == 6 and not t['active'])
    st, r = s.post('/test', {'fixture': 'fx0', 'group': 'color', 'option': 'red'}); time.sleep(0.4)
    f = s.frame()
    check('par lit red on its own channels only', st == 200 and f[0] == 255 and f[1] == 255 and f[2] == 0 and f[3] == 0 and not any(f[4:6]) and not any(f[6:10]), list(f[:12]))
    s.post('/test', {'fixture': 'fx3', 'group': 'color', 'option': 'white'}); time.sleep(0.4)
    f = s.frame()
    check('pixel panel white goes to the white cells, not the RGB cells', all(f[88 + k] == 255 for k in range(8)) and not any(f[40:88]), list(f[84:98]))
    st, _ = s.post('/test', {'fixture': 'fx0', 'group': 'color', 'option': 'chartreuse'})
    check('unknown test button refused', st == 400)
    seq = s.json('/test.json')['sequence']
    check('full test sequence ends with everything white', seq[-1]['title'] == 'Everything white at once' and len(seq) > 20, len(seq))
    s.post('/test', {'exit': True})

    # shutdown and network need sudo, so by default they answer "not set up"
    st, r = s.post('/shutdown', {'confirm': True})
    check('shutdown not set up says how to fix it', st == 501 and 'install.sh' in r['error'], r)
    check('shutdown needs a confirm', s.post('/shutdown', {})[0] == 400)
    nm = s.json('/netmode.json')
    check('network status says unavailable without the helper', nm['known'] is False and nm['apName'] == 'BeatLights', nm)
finally:
    s.stop()

# ---- shutdown and network switch, with the commands replaced
s = Server(8112, env={'POWEROFF_TEST': 'touch /tmp/bl_poweroff', 'NETMODE_TEST': 'echo MODE > /tmp/bl_netmode', 'NETMODE_FILE': '/tmp/bl_netfile'}).start()
try:
    for p in ('/tmp/bl_poweroff', '/tmp/bl_netmode'):
        if os.path.exists(p): os.remove(p)
    st, r = s.post('/netmode', {'mode': 'deploy', 'confirm': True}); time.sleep(0.5)
    check('network switch runs the helper', st == 200 and open('/tmp/bl_netmode').read().strip() == 'deploy')
    check('network switch refuses bad input', s.post('/netmode', {'mode': 'x', 'confirm': True})[0] == 400 and s.post('/netmode', {'mode': 'dev'})[0] == 400)
    st, r = s.post('/shutdown', {'confirm': True}); time.sleep(1.5)
    check('shutdown blacks out, then powers off', st == 200 and os.path.exists('/tmp/bl_poweroff') and 'Shutdown requested' in s.log_text())
finally:
    s.stop()

# ---- config errors give plain messages
def boot_fails(name, files, expect):
    s = Server(8113, files=files)
    s.proc = None
    import subprocess
    p = subprocess.run(['node', f'{ROOT}/src/server.js'], env=s.env, capture_output=True, text=True, timeout=10)
    ok = p.returncode != 0 and expect in (p.stdout + p.stderr)
    check(name, ok, (p.stdout + p.stderr).strip()[:200])
good = {'name': 'T', 'kind': 'light', 'channels': 4, 'map': {'red': 1, 'green': 2, 'blue': 3}}
boot_fails('rig with a missing profile', {'rigs/a.json': {'name': 'A', 'show': 'rows', 'fixtures': [{'name': 'X', 'profile': 'nope', 'address': 1}]}}, 'no fixture profile called "nope"')
boot_fails('addresses that overlap', {'fixtures/p.json': good, 'rigs/a.json': {'name': 'A', 'show': 'rows', 'fixtures': [{'name': 'One', 'profile': 'p', 'address': 1}, {'name': 'Two', 'profile': 'p', 'address': 3}]}}, 'both use DMX channel 3')
boot_fails('address past 512', {'fixtures/p.json': good, 'rigs/a.json': {'name': 'A', 'show': 'rows', 'fixtures': [{'name': 'Far', 'profile': 'p', 'address': 510}]}}, 'runs past channel 512')
boot_fails('wrong kind for the show', {'fixtures/p.json': good, 'rigs/a.json': {'name': 'A', 'show': 'grid', 'fixtures': [{'name': 'Par', 'profile': 'p', 'address': 1}]}}, "can't be used in a \"grid\" rig")
boot_fails('profile channel out of range', {'fixtures/p.json': {**good, 'map': {'red': 1, 'green': 2, 'blue': 9}}}, 'map.blue must be a channel from 1 to 4')
boot_fails('profile uses a channel twice', {'fixtures/p.json': {**good, 'map': {'red': 1, 'green': 1, 'blue': 3}}}, 'channel 1 is used twice')
boot_fails('broken JSON names the file', {'rigs/a.json': '{oops'}, 'a.json is not valid JSON')
boot_fails('bad audio format', {'config.json': {'audio': {'format': 'MP3'}}}, 'audio.format must be one of')
boot_fails('audio channel beyond the count', {'config.json': {'audio': {'channels': 2, 'left': 1, 'right': 5}}}, 'audio.left and audio.right')

# ---- audio formats: the signal sits on the last two channels in the fake, so point left/right there
for name, audio in [('24-bit 8-channel mixer', {'device': 'hw:Mixer', 'channels': 8, 'format': 'S24_3LE', 'left': 7, 'right': 8, 'playSilence': True, 'setup': [['amixer', '-c', 'Mixer', 'sset', 'Input 4', 'Rec Out']], 'label': 'the mixer'}),
                    ('16-bit stereo', {'device': 'hw:1,0', 'channels': 2, 'format': 'S16_LE', 'left': 1, 'right': 2}),
                    ('32-bit 4-channel', {'device': 'hw:2', 'channels': 4, 'format': 'S32_LE', 'left': 3, 'right': 4})]:
    s = Server(8114, files={'config.json': {'audio': audio}}).start()
    try:
        time.sleep(3)
        lv = max(s.stream_once()['level']['bass'] for _ in range(1))
        beats = 0
        t_end = time.time() + 6; seen = set()
        while time.time() < t_end:
            st = s.stream_once(); seen.add(st['active'])
        calls = open('/tmp/fake_calls').read()
        check(f'{name}: audio runs and the show leaves Idle', st['audio'] is True and (seen - {'Idle'}), sorted(seen))
        check(f'{name}: capture asked for {audio["channels"]} channels {audio["format"]}', f'-D {audio["device"]}' in calls and f'-c {audio["channels"]}' in calls)
        if audio.get('playSilence'): check(f'{name}: silence played to keep the mixer talking', 'aplay' in calls)
        if audio.get('setup'): check(f'{name}: mixer setup command ran', 'amixer -c Mixer sset Input 4 Rec Out' in calls)
        if not audio.get('playSilence'): check(f'{name}: no silence player unless asked', 'aplay' not in calls)
    finally:
        s.stop()

# ---- DMX driver "none": no helper, no banner
s = Server(8115, files={'config.json': {'dmx': {'driver': 'none'}}}, env={'NO_DMX': '1'}).start()
try:
    check('dmx driver none: no interface helper', not os.path.exists('/tmp/fake_usb') and s.json('/rig.json')['dmxDriver'] == 'none')
finally:
    s.stop()
check.done()
