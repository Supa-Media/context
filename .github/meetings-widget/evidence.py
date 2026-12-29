from pathlib import Path
import json
import re
import sys

def select(path):
    options = []
    for runtime, devices in json.loads(path.read_text())['devices'].items():
        if '.iOS-' not in runtime:
            continue
        os_version = tuple(map(int, runtime.split('.iOS-')[1].split('-')))
        if os_version < (17,):
            continue
        for device in devices:
            name = device['name']
            if name.startswith('iPhone ') and device.get('isAvailable', True):
                # Prefer devices with 390-point width, then the most recent OS.
                preferred = name in ('iPhone 16e','iPhone 14','iPhone 13','iPhone 12')
                options.append((preferred, os_version, name, device['udid']))
    if not options:
        raise RuntimeError('No compatible iPhone simulator installed')
    print(max(options)[-1])

def export(folder, out):
    remaining = {'fixture-'+mode+'-'+phase for mode in ('light','dark','island')
                 for phase in ('recording','paused')}
    for test in json.loads((folder/'manifest.json').read_text()):
        for item in test['attachments']:
            source = folder/item['exportedFileName']
            name = item.get('suggestedHumanReadableName') or source.name
            match = re.match(r'^(fixture-(?:light|dark|island)-(?:recording|paused))(?:[. _-]|$)', name)
            if not match:
                continue
            stem = match[1]
            if stem not in remaining or source.resolve().parent != folder.resolve():
                raise RuntimeError('Unexpected duplicate or path')
            data = source.read_bytes()
            if not data.startswith(b'\x89PNG\r\n\x1a\n'):
                raise RuntimeError('Expected a PNG screenshot')
            (out/(stem+'.png')).write_bytes(data)
            remaining.remove(stem)
    if remaining:
        raise RuntimeError('Missing evidence: '+str(sorted(remaining)))

if sys.argv[1]=='device':
    select(Path(sys.argv[2]))
elif sys.argv[1]=='export':
    export(Path(sys.argv[2]),Path(sys.argv[3]))
