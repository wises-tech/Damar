"""Synthetic native records in a uniquely owned host; no physical input."""
import ctypes as c
from ctypes import wintypes as w
import json
import subprocess
import sys
import threading
from pathlib import Path


class Key(c.Structure):
    _fields_ = [('down', w.BOOL), ('repeat', w.WORD), ('vk', w.WORD), ('scan', w.WORD), ('char', c.c_wchar), ('control', w.DWORD)]


class Event(c.Union):
    _fields_ = [('key', Key), ('padding', c.c_byte * 16)]


class Record(c.Structure):
    _fields_ = [('kind', w.WORD), ('event', Event)]


def main():
    destination = Path(sys.argv[1])
    destination.mkdir(exist_ok=False)
    root = Path(__file__).resolve().parents[1]
    kernel = c.WinDLL('kernel32', use_last_error=True)
    kernel.CreateFileW.argtypes = [w.LPCWSTR, w.DWORD, w.DWORD, c.c_void_p, w.DWORD, w.DWORD, w.HANDLE]
    kernel.CreateFileW.restype = w.HANDLE
    kernel.GetConsoleMode.argtypes = [w.HANDLE, c.POINTER(w.DWORD)]
    kernel.CloseHandle.argtypes = [w.HANDLE]
    kernel.WriteConsoleInputW.argtypes = [w.HANDLE, c.POINTER(Record), w.DWORD, c.POINTER(w.DWORD)]
    handle = kernel.CreateFileW('CONIN$', 0xC0000000, 3, None, 3, 0, None)
    initial = w.DWORD()
    assert kernel.GetConsoleMode(handle, c.byref(initial))
    child = subprocess.Popen(['python', '-B', '-u', str(root / 'src/cli/native-input.py'), '--prototype', str(root / 'prototype-w5-cli/20261114-000108')], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding='utf-8')
    records = []
    ready = threading.Event()
    complete = threading.Event()
    def read():
        for line in child.stdout:
            event = json.loads(line)
            records.append(event)
            if event['kind'] == 'ready':
                ready.set()
            if event['kind'] == 'key' and event['vk'] == 90:
                complete.set()
    thread = threading.Thread(target=read, daemon=True)
    thread.start()
    try:
        assert ready.wait(5)
        injected = []
        for sample in range(30):
            # One held press, aggregated autorepeat, release, deliberate repress.
            for down, count in [(True, 5 if sample % 2 else 1), (True, 9), (True, 1), (False, 1), (True, 1), (False, 1)]:
                record = Record()
                record.kind = 1
                record.event.key = Key(down, count, 27, 1, '\x1b', 0)
                injected.append(record)
        marker = Record()
        marker.kind = 1
        marker.event.key = Key(True, 1, 90, 44, 'z', 0)
        injected.append(marker)
        array = (Record * len(injected))(*injected)
        written = w.DWORD()
        assert kernel.WriteConsoleInputW(handle, array, len(injected), c.byref(written))
        assert written.value == len(injected)
        assert complete.wait(10)
        child.stdin.close()
        assert child.wait(timeout=5) == 0
        thread.join(2)
        esc = [row for row in records if row.get('kind') == 'key' and row['vk'] == 27]
        assert len(esc) == 180
        for sample in range(30):
            rows = esc[sample * 6: sample * 6 + 6]
            assert [row['down'] for row in rows] == [True, True, True, False, True, False]
            assert [row['repeat'] for row in rows if row['down']] == [False, True, True, False]
        stopped = next(row for row in records if row['kind'] == 'stopped')
        assert stopped['restored']
        final = w.DWORD()
        assert kernel.GetConsoleMode(handle, c.byref(final))
        assert final.value == initial.value
        report = {'classification': 'ACTUAL_NATIVE_READER_SYNTHETIC_CONSOLE_RECORDS', 'samples': 30, 'keyRecords': len(esc), 'heldRepeatAndReleaseProvenance': True, 'restoredMode': final.value, 'initialMode': initial.value, 'pass': True, 'scope': 'Native transport only, not end-to-end cancellation latency or physical typing'}
        (destination / 'result.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    finally:
        if child.poll() is None:
            child.kill()
            child.wait(5)
        kernel.CloseHandle(handle)


if __name__ == '__main__':
    main()
