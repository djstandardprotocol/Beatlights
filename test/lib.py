# Shared helpers for the integration tests: start the server on fake audio and a fake USB DMX box.
import json, os, shutil, subprocess, tempfile, time, urllib.request, urllib.error
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

class Server:
    def __init__(self, port, config=None, files=None, env=None):
        self.port, self.url = port, f'http://localhost:{port}'
        self.dir = tempfile.mkdtemp(prefix='bl-')
        if config is not None:
            shutil.copytree(config, self.dir, dirs_exist_ok=True)
        for name, data in (files or {}).items():
            path = os.path.join(self.dir, name); os.makedirs(os.path.dirname(path), exist_ok=True)
            open(path, 'w').write(data if isinstance(data, str) else json.dumps(data))
        self.env = dict(os.environ, BEATLIGHTS_CONFIG=self.dir, PORT=str(port), PATH=f'{ROOT}/test/fake/bin:' + os.environ['PATH'],
                        PYTHONPATH=f'{ROOT}/test/fake/py', **(env or {}))
        self.proc = None
    def start(self):
        for f in ('/tmp/fake_calls', '/tmp/fake_frame', '/tmp/fake_usb'):
            if os.path.exists(f): os.remove(f)
        self.log = open(self.dir + '/server.log', 'a')
        self.proc = subprocess.Popen(['node', f'{ROOT}/src/server.js'], env=self.env, stdout=self.log, stderr=subprocess.STDOUT)
        for _ in range(50):
            try: urllib.request.urlopen(self.url + '/rig.json'); break
            except Exception: time.sleep(0.1)
        for _ in range(60):                       # wait until audio and the DMX box are both up
            try:
                st = self.stream_once()
                if st['audio'] and (st['interface'] or self.env.get('NO_DMX')): break
            except Exception: pass
            time.sleep(0.2)
        return self
    def stop(self):
        if self.proc: self.proc.terminate(); self.proc.wait(timeout=5); self.proc = None
    def restart(self): self.stop(); return self.start()
    def post(self, path, d):
        try:
            r = urllib.request.urlopen(urllib.request.Request(self.url + path, json.dumps(d).encode(), {'Content-Type': 'application/json'}))
            return r.status, json.loads(r.read() or b'null')
        except urllib.error.HTTPError as e:
            try: body = json.loads(e.read() or b'null')
            except Exception: body = None
            return e.code, body
    def get(self, path): return urllib.request.urlopen(self.url + path).read().decode()
    def json(self, path): return json.loads(self.get(path))
    def frame(self): return open('/tmp/fake_frame', 'rb').read()
    def stream_once(self):
        r = urllib.request.urlopen(self.url + '/stream')
        for line in r:
            if line.startswith(b'data: '): return json.loads(line[6:])
    def log_text(self): return open(self.dir + '/server.log').read()

class Checker:
    def __init__(self): self.bad = 0
    def __call__(self, name, ok, extra=''):
        print(('PASS ' if ok else 'FAIL ') + name, extra if not ok else '')
        if not ok: self.bad += 1
    def done(self):
        print('FAILURES', self.bad); raise SystemExit(1 if self.bad else 0)
