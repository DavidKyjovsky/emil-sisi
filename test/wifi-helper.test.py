"""Run on Raspberry OS: python3 test/wifi-helper.test.py. No live network changes."""
import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('wifi_helper', Path(__file__).resolve().parents[1] / 'scripts/wifi-helper.py')
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)


class WiFiTests(unittest.TestCase):
    def test_keyfile_roundtrip_and_real_nmcli_offline_validation(self):
        from gi.repository import GLib
        text = helper.profile_text('Chata: zahrada \\', 'Test_42! $()"\\ ', 'wpa-psk', '11111111-2222-4333-8444-555555555555', 'wlan0')
        key = GLib.KeyFile()
        key.load_from_data(text, len(text.encode()), GLib.KeyFileFlags.NONE)
        self.assertEqual(key.get_string('wifi', 'ssid'), 'Chata: zahrada \\')
        self.assertEqual(key.get_string('wifi-security', 'psk'), 'Test_42! $()"\\ ')
        self.assertFalse(key.get_boolean('connection', 'autoconnect'))
        result = subprocess.run(['/usr/bin/nmcli', '--offline', 'connection', 'modify', 'connection.id', 'Validation only'], input=text, text=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.assertEqual(result.returncode, 0)

    def attempt(self, fails):
        original = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
        calls = []
        network = {'ssid':'Chata', 'security':'wpa-psk', 'active':False, 'supported':True}
        def nm(*args, **kwargs):
            calls.append(args)
            if args[:2] == ('-g','GENERAL.CON-UUID'):
                return original
            if fails and 'up' in args and original not in args:
                raise RuntimeError('Synthetic failed password')
            return ''
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            old = root/'previous.nmconnection'
            old.write_text('Existing profile must stay unchanged')
            with patch.object(helper, 'PROFILES', root), patch.object(helper, 'status', return_value={'connected':False,'networks':[network]}), patch.object(helper, 'saved_networks', return_value={}), patch.object(helper, 'device', return_value=('wlan0','connected')), patch.object(helper, 'nm', side_effect=nm):
                result = helper.connect({'ssid':'Chata','password':'Test_42!'})
            self.assertEqual(old.read_text(), 'Existing profile must stay unchanged')
            self.assertNotIn('Test_42!', repr(calls))
            candidates = list(root.glob('emil-sisi-wifi-*.nmconnection'))
            if fails:
                self.assertFalse(result['ok'])
                self.assertTrue(result['restored'])
                self.assertFalse(candidates)
                self.assertTrue(any('up' in c and original in c for c in calls))
                self.assertFalse(any('delete' in c and original in c for c in calls))
            else:
                self.assertTrue(result['ok'])
                self.assertEqual(len(candidates), 1)
                self.assertEqual(candidates[0].stat().st_mode & 0o777, 0o600)
                self.assertTrue(any('connection.autoconnect' in c and 'yes' in c for c in calls))
    def test_failed_attempt_restores_old_profile(self):
        self.attempt(True)
    def test_success_keeps_private_credentials_and_enables_reconnect(self):
        self.attempt(False)
    def test_parsing_and_invalid_input(self):
        self.assertEqual(helper.fields(r'*:Chata\: zahrada \\:WPA2:70'), ['*','Chata: zahrada \\','WPA2','70'])
        self.assertEqual(helper.security_kind('WPA2 802.1X'), 'unsupported')
        with self.assertRaises(ValueError):
            helper.validate({'ssid':'bad\nname','password':'Test_42!'})


if __name__ == '__main__':
    unittest.main()
