"""Read-only compatibility checks for the existing-profile launcher."""
import contextlib
import io
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch

cli = runpy.run_path(str(Path(__file__).with_name('existing')))
UA = ('--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 '
      '(KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36')


class ExistingProfileTest(unittest.TestCase):
    def parse(self, *flags, unsafe=False, sep=' '):
        raw = sep.join(['/bin/chrome', '--headless=new', '--user-data-dir=/profile',
                        '--remote-debugging-port=18800', '--password-store=basic', *flags,
                        'about:blank']) + '\0'
        return cli['launch_args'](raw, '/bin/chrome', '/profile', 18800, unsafe)

    def test_sandbox_and_stock_ua(self):
        for sep in [' ', '\0']:
            args = self.parse('--no-sandbox', '--enable-unsafe-swiftshader',
                              '--use-angle=swiftshader', '--mute-audio', UA,
                              '--ozone-platform=headless', '--enable-gpu', unsafe=True, sep=sep)
            self.assertEqual(args, ['--password-store=basic', '--mute-audio', UA, '--enable-gpu'])
            self.assertEqual(self.parse(sep=sep), ['--password-store=basic'])

    def test_reject_unknown_sensitive_or_conflicting_switches(self):
        for flag in [UA + ' private', '--user-agent=private', '--no-sandbox', '--disable-gpu-sandbox',
                     '--proxy-server=private', '--user-data-dir=/other', 'https://private/']:
            with self.subTest(flag=flag), self.assertRaises(ValueError) as exc:
                self.parse(flag)
            self.assertNotIn('private', str(exc.exception))
        with self.assertRaises(ValueError):
            self.parse(unsafe=True)

    def test_profile_color_preserved(self):
        original = {'cdpPort': 18800, 'color': '#bb402a'}
        with patch('subprocess.run') as read:
            read.return_value.returncode = 0
            read.return_value.stdout = '{"cdpPort":18800,"color":"#bb402a"}'
            plan = {'original': cli['settings']('trial'), 'port': 18800}
        self.assertEqual(cli['target'](plan), dict(original, attachOnly=True, headless=False))
        self.assertEqual(plan['original'], original)

    def test_restore_only_reverts_exact_legacy_override(self):
        plan = dict(name='trial', port=18800, original=None, path='/not-a-profile')
        stopped = dict(cdpPort=18800, running=False, pid=None)
        override = cli['target'](plan)
        with patch.dict(cli['restore_legacy'].__globals__, status=lambda name: stopped), \
                patch('subprocess.run') as write, contextlib.redirect_stdout(io.StringIO()):
            for saved, current in [(dict(plan, managed=True), override),
                                   (plan, dict(override, color='#bb402a'))]:
                with patch.dict(cli['restore_legacy'].__globals__, settings=lambda name: current):
                    with self.assertRaisesRegex(ValueError, 'refusing to overwrite'):
                        cli['restore_legacy'](saved)
            write.assert_not_called()
            responses = iter([override, None])
            with patch.dict(cli['restore_legacy'].__globals__, settings=lambda name: next(responses)):
                cli['restore_legacy'](plan)
            write.assert_called_once_with(
                ['openclaw', 'config', 'unset', 'browser.profiles.trial'], check=True, timeout=90)

    def test_check_never_creates_state_or_displays_args(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / 'untouched'
            output = io.StringIO()
            with patch.dict(cli['main'].__globals__, ROOT=root, PLAN=root / 'browser.json',
                            status=lambda name: {'noSandbox': True},
                            capture=lambda info: {'args': [UA]}, settings=lambda name: None), \
                    patch('sys.argv', ['existing', 'check']), patch('os.getuid', return_value=1000), \
                    contextlib.redirect_stdout(output):
                cli['main']()
            self.assertFalse(root.exists())
            self.assertNotIn(UA, output.getvalue())
            self.assertIn('require the Chrome sandbox', output.getvalue())


if __name__ == '__main__':
    unittest.main()
