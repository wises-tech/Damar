"""Actual W5 selection and Windows clipboard, preserving prior clipboard in memory."""
import importlib.util
import json
import os
import re
import subprocess
import sys
from pathlib import Path


def main():
    root = Path(__file__).resolve().parents[1]
    destination = Path(sys.argv[1])
    destination.mkdir(exist_ok=False)
    prototype = root / 'prototype-w5-cli/20261114-000108'
    spec = importlib.util.spec_from_file_location('clipboard_original', prototype / 'console_input.py')
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    original = module.get_clipboard_text()
    marker = 'DAMAR_SYNTHETIC_SELECTION_0123456789'
    child = subprocess.Popen(['python', '-B', '-u', str(root / 'src/cli/w5-renderer.py'), '--prototype', str(prototype)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding='utf-8', env={**os.environ, 'PYTHONIOENCODING': 'utf-8', 'PYTHONDONTWRITEBYTECODE': '1'})
    copied = None
    def frame(state):
        child.stdin.write(json.dumps(state) + '\n')
        child.stdin.flush()
        response = json.loads(child.stdout.readline())
        assert response['ok']
        return response
    try:
        state = {'cols': 120, 'rows': 40, 'messages': [{'role': 'assistant', 'text': marker}]}
        rendered = frame(state)
        plain = re.sub(r'\x1b\[[0-?]*[ -/]*[@-~]', '', rendered['frame'])
        line_number, column = next((index, line.index(marker)) for index, line in enumerate(plain.splitlines()) if marker in line)
        state['mouseEvents'] = [{'kind': 'mouse_down', 'x': column, 'y': line_number}, {'kind': 'mouse_move', 'x': column + len(marker) - 1, 'y': line_number}, {'kind': 'mouse_up', 'x': column + len(marker) - 1, 'y': line_number}]
        selected = frame(state)
        assert selected['selectionActive']
        copied = module.get_clipboard_text()
        assert copied == marker
        state.pop('mouseEvents')
        state['copySelection'] = True
        frame(state)
        assert module.get_clipboard_text() == marker
        state.pop('copySelection')
        state['clearSelection'] = True
        assert not frame(state)['selectionActive']
        report = {'classification': 'ACTUAL_ORIGINAL_W5_SELECTION_WINDOWS_CLIPBOARD', 'pass': True, 'checks': ['actual original selection copies exact synthetic substring on release', 'selection survives separate frames', 'explicit recopy preserves selected snapshot', 'clear removes selection'], 'physicalInput': 'NOT_USED', 'privateClipboardLogged': False, 'priorClipboardRestoration': 'PENDING_FINALLY', 'scope': 'Renderer selection/clipboard contract, not full native mouse drag/focus/resize acceptance'}
    finally:
        current = module.get_clipboard_text()
        # Never clobber another application's clipboard change during the probe.
        restored = module.set_clipboard_text(original) if current == marker else current == original
        child.stdin.close()
        try:
            child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait(5)
    report['priorClipboardRestoration'] = bool(restored)
    report['pass'] = report['pass'] and bool(restored)
    (destination / 'result.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    assert report['pass']


if __name__ == '__main__':
    main()
