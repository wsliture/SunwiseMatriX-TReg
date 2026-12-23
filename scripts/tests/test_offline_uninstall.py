"""Cross-platform isolated uninstall tests: never contact a real Docker daemon."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
MOCK = r"""
import json, os, pathlib, sys
args = sys.argv[1:]
path = pathlib.Path(os.environ["UNINSTALL_STATE"])
state = json.loads(path.read_text())
with open(os.environ["UNINSTALL_EVENTS"], "a", encoding="utf-8") as f:
    f.write(json.dumps(args) + "\n")
containers = state["containers"]
if args[0] == "info":
    print("linux/x86_64" if state["arch"] == "amd64" else "linux/aarch64")
elif args[:2] == ["compose", "version"]:
    print("Docker Compose mock")
elif args[0] == "ps":
    filt = args[args.index("--filter")+1] if "--filter" in args else ""
    for cid, info in containers.items():
        if filt.startswith("label=") and not info["project"]: continue
        if filt.startswith("ancestor=") and info.get("image") != filt[9:]: continue
        print(cid)
elif args[0] == "inspect":
    cid = args[-1]
    info = containers[cid]
    labels = {"com.docker.compose.project.working_dir": info["owner"],
              "com.docker.compose.project.config_files": str(pathlib.Path(info["owner"])/"docker-compose.yml"),
              "com.docker.compose.service": info["service"]}
    if "--format" not in args:
        print(json.dumps([{"Config":{"Labels":labels},"Mounts":[{"Type":"bind","Source":m} for m in info.get("mounts",[])]}]))
    else:
        fmt = args[args.index("--format")+1]
        if "working_dir" in fmt: print(info["owner"])
        elif "config_files" in fmt: print(labels["com.docker.compose.project.config_files"])
        elif "compose.service" in fmt: print(info["service"])
        elif ".Mounts" in fmt: print("\n".join(info.get("mounts",[])))
elif args[0] == "stop":
    if state.get("fail_stop"): sys.exit(1)
elif args[0] == "rm":
    del containers[args[-1]]
elif args[:2] == ["network","ls"]:
    print("\n".join(state["networks"]))
elif args[:2] == ["network","inspect"]:
    print(state["networks"][args[-1]])
elif args[:2] == ["network","rm"]:
    del state["networks"][args[-1]]
elif args[:2] == ["image","ls"]:
    tag = args[args.index("--filter")+1].split("=",1)[1]
    if tag in state["images"]: print("fake-image-id")
elif args[:2] == ["image","rm"]:
    state["images"].remove(args[-1])
else:
    print("Unexpected Docker invocation: "+repr(args),file=sys.stderr)
    sys.exit(95)
path.write_text(json.dumps(state))
"""


class UninstallTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="uninstall mock ")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.deployment = self.root / "deployment"
        self.deployment.mkdir()
        for path in (ROOT / "offline").iterdir():
            if path.suffix in (".sh", ".bat", ".ps1"):
                shutil.copy2(path, self.deployment / path.name)
        shutil.copy2(ROOT / "docker-compose.offline-amd64.yml", self.deployment / "docker-compose.yml")
        self.data = self.deployment / "data"
        (self.data / "projects").mkdir(parents=True)
        (self.data / "opencode-config").mkdir()
        (self.data / "opencode-config/opencode.json.example").write_text("sample")
        (self.data / "opencode-config/opencode.json").write_text("model secret")
        (self.data / "projects/source.docx").write_bytes(b"original")
        (self.deployment / ".env").write_text("secret")
        (self.deployment / "bundle-platform").write_text("amd64\n")
        self.state_path = self.root / "state.json"
        self.events = self.root / "events.jsonl"
        self.services = ["api", "worker", "web", "opencode", "redis", "postgres"]
        self.state = {"arch":"amd64","containers":{s:{"project":True,"owner":str(self.deployment),"service":s}
                                                 for s in self.services},
                      "networks":{"requirements-manager_default":0,"requirements-manager_matrix-proxy":0},
                      "images":[f"requirements-manager-{s}:amd64" for s in self.services]+["unrelated:latest"]}
        mock = self.root / "mock"
        mock.mkdir()
        (mock/"docker.py").write_text(MOCK,encoding="utf-8")
        if os.name == "nt":
            (mock/"docker.cmd").write_text('@echo off\n"%MOCK_PYTHON%" "%~dp0docker.py" %*\nexit /b %errorlevel%\n')
            if not shutil.which("powershell.exe"): self.skipTest("Windows PowerShell required")
        else:
            (mock/"docker").write_text("#!/usr/bin/env python3\n"+MOCK)
            (mock/"docker").chmod(0o755)
        self.env = {**os.environ,"PATH":str(mock)+os.pathsep+os.environ["PATH"],"MOCK_PYTHON":sys.executable,
                    "UNINSTALL_STATE":str(self.state_path),"UNINSTALL_EVENTS":str(self.events)}
        self.save()

    def save(self):
        self.state_path.write_text(json.dumps(self.state))

    def run_uninstall(self, *args, confirmation=None, success=True):
        cmd = (["cmd.exe","/d","/c","call",str(self.deployment/"uninstall.bat"),*args] if os.name=="nt"
               else ["sh",str(self.deployment/"uninstall.sh"),*args])
        result = subprocess.run(cmd,env=self.env,input=(confirmation or "").encode(),
                                capture_output=True,timeout=60)
        self.assertEqual(result.returncode == 0, success, (result.stdout+result.stderr).decode(errors="replace"))
        self.state = json.loads(self.state_path.read_text())
        return result

    def assert_preserved(self):
        self.assertEqual((self.data/"projects/source.docx").read_bytes(),b"original")
        self.assertEqual((self.deployment/".env").read_text(),"secret")

    def test_dry_run_and_foreign_project(self):
        self.run_uninstall("--purge-data","--dry-run")
        self.assert_preserved()
        self.assertEqual(len(self.state["containers"]),6)
        self.state["containers"]["foreign"]={"project":True,"owner":str(self.root/"other"),"service":"api"}
        self.save()
        self.run_uninstall(success=False)
        self.assert_preserved()
        self.assertEqual(len(self.state["containers"]),7)

    def test_default_uninstall_preserves_data_and_shared_images(self):
        self.state["containers"]["external"]={"project":False,"owner":str(self.root/"other"),"service":"other",
                                              "image":"requirements-manager-api:amd64"}
        self.save()
        self.run_uninstall()
        self.assert_preserved()
        self.assertEqual(list(self.state["containers"]),["external"])
        self.assertEqual(set(self.state["images"]),{"unrelated:latest","requirements-manager-api:amd64"})
        self.assertFalse(self.state["networks"])
        self.run_uninstall()
        self.assert_preserved()

    def test_keep_images_and_purge_with_confirmation(self):
        self.run_uninstall("--purge-data",confirmation="NO\n",success=False)
        self.assert_preserved()
        self.assertEqual(len(self.state["containers"]),6)
        self.run_uninstall("--keep-images","--purge-data",confirmation="PURGE\n")
        self.assertFalse((self.deployment/".env").exists())
        self.assertFalse((self.data/"projects").exists())
        self.assertEqual((self.data/"opencode-config/opencode.json.example").read_text(),"sample")
        backups=list(self.root.glob("requirements-manager-uninstall-backup-*"))
        self.assertEqual(len(backups),1)
        self.assertEqual((backups[0]/"data/projects/source.docx").read_bytes(),b"original")
        self.assertEqual((backups[0]/".env").read_text(),"secret")
        self.assertEqual(len(self.state["images"]),7)
        self.run_uninstall("--keep-images","--purge-data",confirmation="PURGE\n")
        self.assertEqual(len(list(self.root.glob("requirements-manager-uninstall-backup-*"))),1)

    def test_arm64_uninstall_preserves_amd64_tags(self):
        (self.deployment/"bundle-platform").write_text("arm64\n")
        shutil.copy2(ROOT/"docker-compose.offline-arm64.yml",self.deployment/"docker-compose.yml")
        self.state["arch"]="arm64"
        self.state["containers"]={}
        self.state["images"] += [f"requirements-manager-{s}:arm64" for s in self.services]
        self.save()
        self.run_uninstall()
        self.assert_preserved()
        self.assertEqual(set(self.state["images"]),{"unrelated:latest",*[f"requirements-manager-{s}:amd64" for s in self.services]})

    def test_external_mount_and_stop_failure_prevent_purge(self):
        self.state["containers"]["external"]={"project":False,"owner":str(self.root/"other"),"service":"other",
                                               "mounts":[str(self.data/"projects")]}
        self.save()
        self.run_uninstall("--purge-data",confirmation="PURGE\n",success=False)
        self.assert_preserved()
        del self.state["containers"]["external"]
        self.state["fail_stop"]=True
        self.save()
        self.run_uninstall("--purge-data",confirmation="PURGE\n",success=False)
        self.assert_preserved()
        self.assertFalse(list(self.root.glob("requirements-manager-uninstall-backup-*")))

if __name__ == "__main__":
    unittest.main()
