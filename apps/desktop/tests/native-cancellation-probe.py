"""Native console records through actual JS controller and owned worker."""
import ctypes as c
from ctypes import wintypes as w
import json
import queue
import subprocess
import sys
import threading
import time
from pathlib import Path
from importlib.util import spec_from_file_location, module_from_spec


def main():
    root = Path(__file__).resolve().parents[1]
    spec = spec_from_file_location('record_types', root / 'tests/native-record-probe.py')
    records_module = module_from_spec(spec)
    spec.loader.exec_module(records_module)
    Record, Key = records_module.Record, records_module.Key
    destination = Path(sys.argv[1])
    destination.mkdir(exist_ok=False)
    kernel = c.WinDLL('kernel32', use_last_error=True)
    kernel.CreateFileW.argtypes = [w.LPCWSTR, w.DWORD, w.DWORD, c.c_void_p, w.DWORD, w.DWORD, w.HANDLE]
    kernel.CreateFileW.restype = w.HANDLE
    kernel.WriteConsoleInputW.argtypes = [w.HANDLE, c.POINTER(Record), w.DWORD, c.POINTER(w.DWORD)]
    kernel.CloseHandle.argtypes = [w.HANDLE]
    handle = kernel.CreateFileW('CONIN$', 0xC0000000, 3, None, 3, 0, None)
    child = subprocess.Popen(['node', str(root / 'tests/native-cancellation-child.cjs')], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding='utf-8')
    events = queue.Queue()
    def read():
        for line in child.stdout:
            events.put(json.loads(line))
    threading.Thread(target=read, daemon=True).start()
    def send(down, count=1):
        record = Record()
        record.kind = 1
        record.event.key = Key(down, count, 27, 1, '\x1b', 0)
        written = w.DWORD()
        assert kernel.WriteConsoleInputW(handle, c.byref(record), 1, c.byref(written))
        assert written.value == 1
    rows = []
    try:
        assert events.get(timeout=5)['type'] == 'READY'
        for scenario in ['held', 'deliberate-double']:
            for sample in range(30):
                child.stdin.write(json.dumps({'type': 'START', 'scenario': scenario, 'sample': sample}) + '\n')
                child.stdin.flush()
                assert events.get(timeout=5)['type'] == 'RUNNING'
                send(True)
                time.sleep(.12)
                if scenario == 'held':
                    send(True, 12)
                    send(True)
                else:
                    send(False)
                    send(True)
                send(False)
                row = events.get(timeout=5)
                assert row['type'] == 'RESULT'
                assert row['acks'] == 1 and row['dispatches'] == 1
                assert row['escalations'] == (0 if scenario == 'held' else 1)
                rows.append(row)
        child.stdin.write('{"type":"CLOSE"}\n')
        child.stdin.flush()
        receipt = events.get(timeout=5)
        assert receipt['type'] == 'RESTORED' and receipt['restored']
        child.stdin.close()
        assert child.wait(timeout=5) == 0
        report = {'classification': 'NATIVE_RECORD_CONTROLLER_OWNED_WORKER_CANCELLATION', 'samplesPerScenario': 30, 'pass': True, 'results': rows, 'restoration': receipt, 'scope': 'Actual native transport and workers, not rendered ACK latency or full host acceptance'}
        (destination / 'result.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    finally:
        if child.poll() is None:
            child.kill()
            child.wait(5)
        kernel.CloseHandle(handle)


if __name__ == '__main__':
    main()
