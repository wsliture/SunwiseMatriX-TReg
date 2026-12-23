"""Native Linux build tests (mock Docker), plus portable package-format tests."""
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest

from test_offline_windows import MOCK

ROOT = Path(__file__).resolve().parents[2]
HELPER = ROOT / "scripts/offline-package.py"


def make_elf(path, arch):
    header = bytearray(20)
    header[:6] = b"\x7fELF\x02\x01"
    header[18] = 62 if arch == "amd64" else 183
    path.write_bytes(header)


def image_tags(arch):
    return [f"requirements-manager-{service}:{arch}" for service in
            ("api", "worker", "web", "opencode", "postgres", "redis")]


def verify_package(test, package, arch):
    manifest = json.loads((package / "manifest.json").read_text(encoding="utf-8"))
    test.assertEqual(manifest["platform"], f"linux/{arch}")
    test.assertEqual(manifest["images"], image_tags(arch))
    test.assertEqual(manifest["uniqueImageLayerBytes"], 5)
    test.assertEqual((package / "bundle-platform").read_bytes(), f"{arch}\n".encode())
    test.assertIn(b"\r\n", (package / "install.bat").read_bytes())
    test.assertNotIn(b"\r", (package / "install.sh").read_bytes())
    test.assertTrue((package / "offline-manager.ps1").read_bytes().startswith(b"\xef\xbb\xbf"))
    checksums = (package / "SHA256SUMS").read_bytes()
    test.assertNotIn(b"\r", checksums)
    for line in checksums.decode("ascii").splitlines():
        digest, name = line.split("  ", 1)
        test.assertEqual(digest, hashlib.sha256((package / name).read_bytes()).hexdigest())
    for path in ("install.bat", "upgrade.sh", "uninstall.sh", "uninstall.bat", "offline-manager.ps1", "bundle-platform"):
        test.assertIn(path.encode(), checksums)


class PackageHelperTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="offline package ")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def helper(self, *args, success=True):
        result = subprocess.run([sys.executable, str(HELPER), *map(str, args)],
                                capture_output=True, text=True, timeout=30)
        if success:
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        else:
            self.assertNotEqual(result.returncode, 0)
        return result

    def assemble(self, arch, name):
        package = self.root / name
        package.mkdir()
        compose = self.root / "compose"
        make_elf(compose, arch)
        tags = image_tags(arch)
        with tarfile.open(package / f"SunwiseMatriX-TReg-{arch}-images.tar", "w") as tar:
            for filename, data in [
                ("layer.tar", b"layer"),
                ("manifest.json", json.dumps([{"RepoTags": [tag], "Layers": ["layer.tar"]} for tag in tags]).encode()),
            ]:
                item = tarfile.TarInfo(filename)
                item.size = len(data)
                tar.addfile(item, io.BytesIO(data))
        self.helper("assemble", ROOT, package, arch, "v2.39.2", compose, *tags)
        return package

    def test_both_package_formats_and_elf(self):
        for arch in ("amd64", "arm64"):
            with self.subTest(arch=arch):
                package = self.assemble(arch, arch)
                verify_package(self, package, arch)
                self.helper("check-elf", package / "bin/docker-compose", 62 if arch == "amd64" else 183)
                self.helper("check-elf", package / "bin/docker-compose", 183 if arch == "amd64" else 62, success=False)
                self.helper("check-output", package, f"linux/{arch}")
                self.helper("check-output", package, "linux/other", success=False)
                (package / ".env").write_text("secret=keep")
                self.helper("check-output", package, f"linux/{arch}", success=False)
                self.assertEqual((package / ".env").read_text(), "secret=keep")

    def test_publish_replaces_build_but_refuses_deployment(self):
        output = self.assemble("amd64", "output")
        Path(str(output) + ".tar.gz").write_bytes(b"old archive")
        staged = self.assemble("amd64", "staged")
        Path(str(staged) + ".tar.gz").write_bytes(b"new archive")
        self.helper("publish", staged, output, "linux/amd64")
        self.assertEqual(Path(str(output) + ".tar.gz").read_bytes(), b"new archive")
        verify_package(self, output, "amd64")
        self.assertTrue((self.root / "previous-directory").is_dir())
        (output / "data/projects").mkdir()
        self.helper("check-output", output, "linux/amd64", success=False)


@unittest.skipUnless(os.name == "posix" and shutil.which("bash"), "Native POSIX Bash required")
class LinuxBuildTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="offline bash ")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        mock_dir = self.root / "mock"
        mock_dir.mkdir()
        docker = mock_dir / "docker"
        docker.write_text("#!/usr/bin/env python3\n" + MOCK)
        docker.chmod(0o755)
        # Any PowerShell invocation must fail, even if installed on the machine.
        for name in ("pwsh", "powershell", "curl"):
            path = mock_dir / name
            path.write_text("#!/bin/sh\nexit 99\n")
            path.chmod(0o755)
        self.events = self.root / "events.jsonl"
        self.cache = self.root / "cache"
        self.cache.mkdir()
        self.env = {**os.environ, "PATH": str(mock_dir) + os.pathsep + os.environ["PATH"],
                    "MOCK_EVENTS": str(self.events)}

    def build(self, arch, *flags, mock_arch=None):
        compose_arch = "x86_64" if arch == "amd64" else "aarch64"
        make_elf(self.cache / f"docker-compose-v2.39.2-linux-{compose_arch}", arch)
        output = self.root / f"SunwiseMatriX-TReg-{arch}-offline"
        result = subprocess.run(["bash", str(ROOT / f"scripts/build-{arch}-offline.sh"),
                                 "--output-directory", str(output), "--download-cache-directory", str(self.cache),
                                 *flags], env={**self.env, "MOCK_ARCH": mock_arch or arch},
                                capture_output=True, text=True, timeout=60)
        return result, output

    def test_native_build_both_architectures(self):
        for arch in ("amd64", "arm64"):
            with self.subTest(arch=arch):
                self.events.write_text("")
                result, output = self.build(arch, "--reuse-local-third-party-images")
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                verify_package(self, output, arch)
                calls = [json.loads(line) for line in self.events.read_text().splitlines()]
                builds = [call for call in calls if call[:2] == ["buildx", "build"]]
                self.assertEqual(len(builds), 4)
                self.assertTrue(all(call[call.index("--platform") + 1] == f"linux/{arch}" for call in builds))
                self.assertTrue(os.access(output / "bin/docker-compose", os.X_OK))
                self.assertTrue(Path(str(output) + ".tar.gz").is_file())
                # Compatible spellings and skip-build, plus a safe rerun.
                result, output = self.build(arch, "-SkipBuild", "-ReuseLocalThirdPartyImages")
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                verify_package(self, output, arch)
                (output / ".env").write_text("data=keep")
                result, _ = self.build(arch, "--skip-build", "--reuse-local-third-party-images")
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual((output / ".env").read_text(), "data=keep")

    def test_incorrect_image_architecture_rejected(self):
        result, output = self.build("amd64", "--skip-build", "--reuse-local-third-party-images", mock_arch="arm64")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(output.exists())
        self.assertFalse(any(json.loads(line)[:2] == ["image", "save"] for line in self.events.read_text().splitlines()))


if __name__ == "__main__":
    unittest.main()
