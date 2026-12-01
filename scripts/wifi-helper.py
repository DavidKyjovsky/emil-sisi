#!/usr/bin/python3 -I
"""Root-owned, narrow Wi-Fi helper. JSON on stdin; never print credentials."""
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import uuid

NMCLI = '/usr/bin/nmcli'
PROFILES = Path('/etc/NetworkManager/system-connections')


def nm(*args, timeout=12):
    result = subprocess.run([NMCLI, '--colors', 'no', *args], stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                            timeout=timeout, env={'PATH':'/usr/bin:/bin', 'LC_ALL':'C'})
    if result.returncode:
        raise RuntimeError('Správce Wi-Fi požadavek nedokončil.')
    return result.stdout.rstrip('\n')


def fields(line):
    values, current, escaped = [], '', False
    for char in line:
        if escaped:
            current += char
            escaped = False
        elif char == '\\':
            escaped = True
        elif char == ':':
            values.append(current)
            current = ''
        else:
            current += char
    values.append(current + ('\\' if escaped else ''))
    return values


def device():
    for line in nm('-t', '-f', 'DEVICE,TYPE,STATE', 'device', 'status').splitlines():
        row = fields(line)
        if len(row) == 3 and row[1] == 'wifi':
            return row[0], row[2]
    return None, ''


def saved_networks():
    saved = {}
    for line in nm('-t', '-f', 'UUID,TYPE', 'connection', 'show').splitlines():
        row = fields(line)
        if len(row) == 2 and row[1] == '802-11-wireless':
            try:
                ssid = fields(nm('-g', '802-11-wireless.ssid', 'connection', 'show', 'uuid', row[0]))[0]
                saved.setdefault(ssid, []).append(row[0])
            except RuntimeError:
                pass
    return saved


def security_kind(security):
    if '802.1X' in security or 'WEP' in security or 'OWE' in security:
        return 'unsupported'
    if 'WPA3' in security and 'WPA2' not in security:
        return 'sae'
    if 'WPA' in security:
        return 'wpa-psk'
    return 'open' if security in ('', '--') else 'unsupported'


def status(rescan=False):
    iface, state = device()
    if not iface:
        return {'available':False, 'connected':False, 'networks':[], 'message':'Wi-Fi adaptér není dostupný.'}
    if rescan:
        nm('radio', 'wifi', 'on')
    saved = saved_networks()
    networks = {}
    for line in nm('-t', '-f', 'IN-USE,SSID,SECURITY,SIGNAL', 'device', 'wifi', 'list',
                   'ifname', iface, '--rescan', 'yes' if rescan else 'no', timeout=22).splitlines():
        row = fields(line)
        if len(row) != 4 or not row[1] or any(ord(c) < 32 for c in row[1]):
            continue
        used, ssid, security, signal = row
        kind = security_kind(security)
        item = {'ssid':ssid, 'security':kind, 'signal':int(signal) if signal.isdigit() else 0,
                'active':used == '*', 'saved':ssid in saved, 'supported':kind != 'unsupported'}
        old = networks.get(ssid)
        if old is None or item['active'] or (not old['active'] and item['signal'] > old['signal']):
            networks[ssid] = item
    current = next((x['ssid'] for x in networks.values() if x['active']), '')
    return {'available':True, 'connected':state == 'connected', 'ssid':current,
            'networks':sorted(networks.values(), key=lambda n:(not n['active'], -n['signal'], n['ssid']))}


def validate(data):
    ssid, password = data.get('ssid'), data.get('password', '')
    if not isinstance(ssid, str) or not 1 <= len(ssid.encode('utf-8')) <= 32 or any(ord(c) < 32 or ord(c) == 127 for c in ssid):
        raise ValueError('Vyberte název Wi-Fi ze seznamu.')
    if not isinstance(password, str) or len(password) > 64 or any(ord(c) < 32 or ord(c) == 127 for c in password):
        raise ValueError('Heslo není platné.')
    return ssid, password


def profile_text(ssid, password, key_mgmt, identity, iface):
    from gi.repository import GLib
    key = GLib.KeyFile()
    values = {'connection':{'id':'EmilSisi – '+ssid, 'uuid':identity, 'type':'wifi', 'interface-name':iface},
              'wifi':{'ssid':ssid, 'mode':'infrastructure'}, 'ipv4':{'method':'auto'}, 'ipv6':{'method':'auto'}}
    if key_mgmt != 'open':
        values['wifi-security'] = {'key-mgmt':key_mgmt, 'psk':password}
    for group, entries in values.items():
        for name, value in entries.items():
            key.set_string(group, name, value)
    key.set_boolean('connection', 'autoconnect', False)
    key.set_integer('connection', 'autoconnect-priority', 10)
    return key.to_data()[0]


def connect(data):
    ssid, password = validate(data)
    snapshot = status()
    network = next((n for n in snapshot['networks'] if n['ssid'] == ssid), None)
    if network is None:
        return {'ok':False, 'message':'Síť teď není v dosahu. Obnovte seznam a zkuste to znovu.'}
    if not network['supported']:
        return {'ok':False, 'message':'Tato síť vyžaduje zvláštní přihlášení. Použijte domácí Wi-Fi nebo hotspot telefonu.'}
    if network['active'] and snapshot['connected']:
        return {'ok':True, 'message':'K této Wi-Fi už je zařízení připojené.', 'state':snapshot}
    saved = saved_networks().get(ssid, [])
    if network['security'] == 'open':
        if data.get('allowOpen') is not True:
            return {'ok':False, 'message':'Potvrďte připojení k síti bez hesla.'}
        password = ''
    elif not password and not saved:
        return {'ok':False, 'message':'Zadejte heslo k této síti.'}
    elif password:
        valid = 8 <= len(password) <= 63 and password.isascii()
        valid = valid or (network['security'] == 'wpa-psk' and bool(re.fullmatch('[0-9a-fA-F]{64}', password)))
        if not valid:
            return {'ok':False, 'message':'Heslo má mít 8 až 63 znaků bez diakritiky (nebo 64 hexadecimálních znaků pro WPA2).'}
    iface, _ = device()
    previous = nm('-g', 'GENERAL.CON-UUID', 'device', 'show', iface)
    identity = saved[0] if saved and not password else str(uuid.uuid4())
    candidate = None
    try:
        if not saved or password:
            candidate = PROFILES / ('emil-sisi-wifi-'+identity+'.nmconnection')
            content = profile_text(ssid, password, network['security'], identity, iface)
            with os.fdopen(os.open(candidate, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as out:
                out.write(content)
                out.flush()
                os.fsync(out.fileno())
            nm('connection', 'load', str(candidate))
        nm('--wait', '35', 'connection', 'up', 'uuid', identity, 'ifname', iface, timeout=40)
        nm('connection', 'modify', 'uuid', identity, 'connection.autoconnect', 'yes')
        # Activation with --wait confirms association, authentication and IP setup.
        return {'ok':True, 'message':'Wi-Fi je připojená a uložená pro příští zapnutí.', 'state':status()}
    except (RuntimeError, subprocess.TimeoutExpired):
        # Only remove this newly created failed attempt. Existing networks survive.
        if candidate:
            try:
                nm('connection', 'delete', 'uuid', identity)
            except (RuntimeError, subprocess.TimeoutExpired):
                pass
            candidate.unlink(missing_ok=True)
        restored = False
        if re.fullmatch('[0-9a-f-]{36}', previous) and previous != identity:
            try:
                nm('--wait', '15', 'connection', 'up', 'uuid', previous, 'ifname', iface, timeout=20)
                restored = True
            except (RuntimeError, subprocess.TimeoutExpired):
                pass
        return {'ok':False, 'message':'Připojení se nepodařilo. Zkontrolujte heslo a sílu signálu.', 'restored':restored}


def main():
    if os.geteuid() != 0 or len(sys.argv) != 1:
        raise ValueError('Pomocník Wi-Fi není připravený.')
    data = json.loads(sys.stdin.buffer.read(8193))
    if not isinstance(data, dict) or data.get('action') not in ('status', 'scan', 'connect'):
        raise ValueError('Neznámý požadavek pro Wi-Fi.')
    Path('/run/sisi-wifi').mkdir(mode=0o700, exist_ok=True)
    with open('/run/sisi-wifi/operation.lock', 'w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        result = connect(data) if data['action'] == 'connect' else status(data['action'] == 'scan')
        print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    try:
        main()
    except ValueError:
        print(json.dumps({'ok':False, 'message':'Požadavek na Wi-Fi není platný.'}))
    except Exception:
        # Never pass raw subprocess exceptions, commands or secrets to the browser/log.
        print(json.dumps({'ok':False, 'message':'Wi-Fi teď neodpovídá. Zkuste to za chvilku.'}))
