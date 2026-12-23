"""Offline build and Windows launcher regression tests without a Docker daemon."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
MOCK = r"""
import io, json, os, pathlib, sys, tarfile
args = sys.argv[1:]
arch = os.environ['MOCK_ARCH']
with open(os.environ['MOCK_EVENTS'], 'a', encoding='utf-8') as f:
    f.write(json.dumps(args) + '\n')
if args[:2] == ['image','inspect']:
    print(arch)
elif args[:2] == ['image','save']:
    dest = args[args.index('-o') + 1]
    tags = args[args.index('-o') + 2:]
    with tarfile.open(dest, 'w') as tar:
        for name, data in [('layer.tar', b'layer'), ('manifest.json', json.dumps([{'RepoTags': [t], 'Layers': ['layer.tar']} for t in tags]).encode())]:
            item = tarfile.TarInfo(name); item.size = len(data); tar.addfile(item, io.BytesIO(data))
elif args[:2] == ['run','-d']:
    print('test-container')
elif args[0] == 'info' and '--format' in args:
    print('linux/' + ('x86_64' if arch == 'amd64' else 'aarch64'))
elif args[0] == 'compose' and 'ps' in args and '-q' in args:
    if '--status' in args: print('opencode-id\napi-id\nworker-id\nweb-id')
    else: print(args[-1] + '-id')
elif args[0] == 'inspect': print('healthy')
elif args[0] == 'cp':
    pathlib.Path(args[-1]).write_bytes(b'PGDMP\x00\xff')
elif args[0] == 'run' and '--entrypoint' in args and args[args.index('--entrypoint')+1] == 'tar':
    mount = next(args[i+1] for i,x in enumerate(args) if x == '-v' and args[i+1].endswith(':/backup'))
    pathlib.Path(mount[:-8], 'persistent-data.tar.gz').write_bytes(b'backup')
"""

@unittest.skipUnless(os.name == 'nt' and shutil.which('powershell.exe'), 'Windows PowerShell required')
class WindowsOfflineTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='matrix offline ')
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.mock = self.root / 'mock'
        self.mock.mkdir()
        (self.mock / 'docker.py').write_text(MOCK, encoding='utf-8')
        (self.mock / 'docker.cmd').write_text('@echo off\n"%MOCK_PYTHON%" "%~dp0docker.py" %*\nexit /b %errorlevel%\n')
        self.events = self.root / 'events.jsonl'
        self.env = {**os.environ, 'PATH': str(self.mock)+os.pathsep+os.environ['PATH'],
                    'MOCK_ARCH': 'amd64', 'MOCK_PYTHON': sys.executable, 'MOCK_EVENTS': str(self.events)}

    def run_ps(self, path, *args, env=None):
        return subprocess.run(['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', str(path), *args],
                              env=env or self.env, capture_output=True, timeout=100)

    def run_bat(self, path, *args, env=None):
        return subprocess.run(['cmd.exe','/d','/c','call',str(path),*args],
                              env=env or self.env, capture_output=True, timeout=100)

    def assert_success(self, result):
        self.assertEqual(result.returncode, 0, (result.stdout+result.stderr).decode(errors='replace'))

    def build(self, arch):
        cache = self.root / 'cache'
        cache.mkdir(exist_ok=True)
        elf = bytearray(20); elf[:6] = b'\x7fELF\x02\x01'; elf[18] = 0x3e if arch == 'amd64' else 0xb7
        compose_arch = 'x86_64' if arch == 'amd64' else 'aarch64'
        (cache / ('docker-compose-v2.39.2-linux-'+compose_arch)).write_bytes(elf)
        output = self.root / ('SunwiseMatriX-TReg-'+arch+'-offline')
        result = self.run_ps(ROOT/'scripts'/f'build-{arch}-offline.ps1', '-OutputDirectory', str(output),
                             '-DownloadCacheDirectory', str(cache), '-ReuseLocalThirdPartyImages', env={**self.env,'MOCK_ARCH':arch})
        self.assert_success(result)
        manifest = json.loads((output/'manifest.json').read_text(encoding='utf-8-sig'))
        self.assertEqual(manifest['platform'], 'linux/'+arch)
        self.assertEqual(len(manifest['images']), 6)
        self.assertTrue(all(i.endswith(':'+arch) for i in manifest['images']))
        self.assertTrue((output/f'SunwiseMatriX-TReg-{arch}-images.tar').is_file())
        self.assertTrue(Path(str(output)+'.tar.gz').is_file())
        for line in (output/'SHA256SUMS').read_text(encoding='ascii').splitlines():
            digest, name = line.split('  ',1)
            self.assertEqual(digest, hashlib.sha256((output/name).read_bytes()).hexdigest())
        self.assertIn('install.bat', (output/'SHA256SUMS').read_text())
        self.assertIn('uninstall.bat', (output/'SHA256SUMS').read_text())
        self.assertIn('uninstall.sh', (output/'SHA256SUMS').read_text())
        self.assertIn('bundle-platform', (output/'SHA256SUMS').read_text())
        return output

    def test_windows_upgrade_preserves_configuration_and_binary_dump(self):
        source = self.build('amd64')
        target = self.root / 'old deployment'
        target.mkdir()
        for directory in ('postgres','redis','projects','opencode-config','minio'):
            (target/'data'/directory).mkdir(parents=True)
        env_text = (ROOT/'.env.offline.example').read_text(encoding='utf-8').replace('replace-with-', 'test-only-secret-')
        (target/'.env').write_text(env_text,encoding='utf-8')
        config = '{"model":"test/model","plugin":["file:///plugin/dist/index.js"]}'
        (target/'data/opencode-config/opencode.json').write_text(config)
        (target/'data/projects/source.docx').write_bytes(b'original')
        (target/'data/minio/legacy').write_text('legacy')
        old_compose = (ROOT/'docker-compose.offline-amd64.yml').read_text(encoding='utf-8')
        (target/'docker-compose.yml').write_text(old_compose,encoding='utf-8')
        before = len(self.events.read_text().splitlines())
        self.assertNotEqual(self.run_bat(source/'upgrade.bat',str(target),env={**self.env,'MOCK_ARCH':'arm64'}).returncode,0)
        self.assertFalse(any('down' in json.loads(e) or 'load' in json.loads(e)
                             for e in self.events.read_text().splitlines()[before:]))
        self.assert_success(self.run_bat(source/'upgrade.bat',str(target)))
        self.assertEqual((target/'.env').read_text(encoding='utf-8'),env_text)
        self.assertEqual((target/'data/opencode-config/opencode.json').read_text(),config)
        self.assertEqual((target/'data/projects/source.docx').read_bytes(),b'original')
        self.assertEqual((target/'data/minio/legacy').read_text(),'legacy')
        backup = next((self.root/'requirements-manager-backups').iterdir())
        self.assertEqual((backup/'matrix_requirements.dump').read_bytes(), b'PGDMP\x00\xff')
        self.assertTrue((backup/'persistent-data.tar.gz').exists())
        self.assertTrue((target/'upgrade.bat').exists())
        self.assertTrue((target/'uninstall.bat').exists())
        self.assertTrue((target/'uninstall.sh').exists())

    def test_both_build_architectures_and_install_windows(self):
        for arch in ('amd64','arm64'):
            with self.subTest(arch=arch):
                output = self.build(arch)
                wrong = 'arm64' if arch == 'amd64' else 'amd64'
                count = len(self.events.read_text().splitlines())
                result = self.run_ps(output/'offline-manager.ps1','install',env={**self.env,'MOCK_ARCH':wrong})
                self.assertNotEqual(result.returncode,0)
                new_events = self.events.read_text().splitlines()[count:]
                self.assertFalse(any(json.loads(e)[0]=='load' for e in new_events))
                self.assert_success(self.run_ps(output/'offline-manager.ps1','install',env={**self.env,'MOCK_ARCH':arch}))
                self.assertTrue((output/'.env').is_file())
                self.assertTrue((output/'data/projects').is_dir())
                # Reinstall must not replace user configuration.
                (output/'.env').write_bytes(b'preserved')
                self.assert_success(self.run_ps(output/'offline-manager.ps1','install',env={**self.env,'MOCK_ARCH':arch}))
                self.assertEqual((output/'.env').read_bytes(),b'preserved')
                self.assert_success(self.run_bat(output/'compose.bat','ps','--status','running'))
                # Integrity checks happen before image import.
                (output/'docker-compose.yml').write_bytes(b'corrupted')
                count = len(self.events.read_text().splitlines())
                self.assertNotEqual(self.run_ps(output/'offline-manager.ps1','install').returncode,0)
                self.assertEqual(len(self.events.read_text().splitlines()),count)

if __name__ == '__main__':
    unittest.main()
