class USBError(Exception): pass
class Dev:
    def __init__(s): s.n=0; s.lit=0
    def is_kernel_driver_active(s,i): return False
    def set_configuration(s,n): pass
    def clear_halt(s,e): pass
    def write(s,e,d,timeout=0):
        if len(d)==522:
            s.n+=1
            assert d[:10]==b"sTRt"+bytes([1,0,2,2,0,0])
            s.lit += any(d[10:])
            open('/tmp/fake_frame','wb').write(bytes(d[10:]))
            with open('/tmp/fake_usb','w') as f: f.write(f"{s.n} {s.lit} {int(any(d[10:]))}")
        return len(d)
def find(**kw): return Dev()
