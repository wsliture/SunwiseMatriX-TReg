"""Standard-library packaging helpers for the native Linux offline builder.

No Docker calls here: Bash owns the build, verification and image export.
"""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import tarfile
from datetime import datetime, timezone


def check_output(output, platform):
    """Only replace a previous generated package; never a deployed workspace."""
    output = Path(output)
    if output.name in ("", ".", "..") or output.is_symlink():
        raise ValueError(f"Unsafe output directory: {output}")
    archive = Path(str(output) + ".tar.gz")
    if archive.is_symlink() or (archive.exists() and not archive.is_file()):
        raise ValueError(f"Unsafe output archive: {archive}")
    if not output.exists():
        if archive.exists():
            raise ValueError(f"Existing archive without build directory: {archive}")
        return
    if not output.is_dir():
        raise ValueError(f"Not a directory: {output}")
    manifest = json.loads((output / "manifest.json").read_text(encoding="utf-8-sig"))
    if manifest["platform"] != platform:
        raise ValueError(f"Output belongs to another architecture: {output}")
    # Generated files are recorded in SHA256SUMS. Reject arbitrary extra data,
    # symlinks and empty runtime directories (even if no database was initialized).
    allowed = {"SHA256SUMS", "manifest.json"}
    for line in (output / "SHA256SUMS").read_text(encoding="ascii").splitlines():
        _, name = line.split("  ", 1)
        path = Path(name)
        if path.is_absolute() or ".." in path.parts:
            raise ValueError("Invalid previous package manifest")
        allowed.add(path.as_posix())
    allowed_dirs = {"bin", "data", "data/opencode-config"}
    for path in output.rglob("*"):
        name = path.relative_to(output).as_posix()
        if path.is_symlink() or (path.is_dir() and name not in allowed_dirs) or (
            not path.is_dir() and name not in allowed
        ):
            raise ValueError(f"Refusing to overwrite deployed or non-build data: {path}")
    for name in (".env", "data/opencode-config/opencode.json", "data/postgres", "data/redis", "data/projects"):
        if (output / name).exists():
            raise ValueError(f"Refusing to overwrite deployed data: {output / name}")


def check_elf(path, machine):
    try:
        with Path(path).open("rb") as stream:
            header = stream.read(20)
    except OSError:
        return False
    return (len(header) == 20 and header[:6] == b"\x7fELF\x02\x01"
            and int.from_bytes(header[18:20], "little") == int(machine))


def checksum(path):
    sha = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            sha.update(block)
    return sha.hexdigest()


def image_statistics(path):
    with tarfile.open(path, "r:") as archive:
        source = archive.extractfile("manifest.json")
        if source is None:
            raise ValueError("Missing docker save manifest")
        manifest = json.load(source)
        unique = {}
        for image in manifest:
            size = 0
            for name in image["Layers"]:
                if name not in unique:
                    unique[name] = archive.getmember(name).size
                size += unique[name]
            print(f'{", ".join(image["RepoTags"] or [])}: {size / 2**20:.1f} MiB (including shared layers)')
    return sum(unique.values())


def assemble(project, output, architecture, compose_version, compose_cache, images):
    project, output = Path(project), Path(output)
    archive_name = f"SunwiseMatriX-TReg-{architecture}-images.tar"
    (output / "bin").mkdir()
    (output / "data/opencode-config").mkdir(parents=True)
    for src, dst in [
        (f"docker-compose.offline-{architecture}.yml", "docker-compose.yml"),
        (".env.offline.example", ".env.example"),
        ("offline/opencode.json.example", "data/opencode-config/opencode.json.example"),
        ("offline/README-OFFLINE.md", "README-OFFLINE.md"),
    ]:
        shutil.copyfile(project / src, output / dst)
    shutil.copyfile(compose_cache, output / "bin/docker-compose")
    (output / "bin/docker-compose").chmod(0o755)
    for source in sorted((project / "offline").iterdir()):
        suffix = source.suffix
        if not source.is_file() or suffix not in (".sh", ".bat", ".ps1"):
            continue
        content = source.read_text(encoding="utf-8-sig")
        target = output / source.name
        # Match the Windows builder: LF for sh, CRLF for bat, BOM for ps1.
        target.write_bytes(content.replace("\n", "\r\n").encode("utf-8") if suffix == ".bat"
                           else content.encode("utf-8-sig" if suffix == ".ps1" else "utf-8"))
        if suffix == ".sh":
            target.chmod(0o755)
    (output / "bundle-platform").write_bytes(f"{architecture}\n".encode("ascii"))
    archive = output / archive_name
    unique_bytes = image_statistics(archive)
    manifest = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "platform": f"linux/{architecture}",
        "product": "SunwiseMatriX-TReg",
        "imageArchive": archive_name,
        "composeVersion": compose_version,
        "externalPort": 8089,
        "images": images,
        "imageArchiveBytes": archive.stat().st_size,
        "uniqueImageLayerBytes": unique_bytes,
    }
    files = sorted(path for path in output.rglob("*") if path.is_file())
    (output / "SHA256SUMS").write_bytes("".join(
        f"{checksum(path)}  {path.relative_to(output).as_posix()}\n" for path in files
    ).encode("ascii"))
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Image archive: {archive.stat().st_size / 2**20:.1f} MiB; unique layers: {unique_bytes / 2**20:.1f} MiB")


def publish(package, output, platform):
    package, output = Path(package), Path(output)
    check_output(output, platform)
    # Stage is a sibling within the output parent, so rename does not cross filesystems.
    staged_archive, target_archive = Path(str(package) + ".tar.gz"), Path(str(output) + ".tar.gz")
    old_dir, old_archive = package.parent / "previous-directory", package.parent / "previous-archive"
    if old_dir in (package, staged_archive) or old_archive in (package, staged_archive):
        raise ValueError("Output name collides with staging paths")
    moves = []
    try:
        for src, dst in ((output, old_dir), (target_archive, old_archive),
                         (package, output), (staged_archive, target_archive)):
            if src.exists():
                os.rename(src, dst)
                moves.append((src, dst))
    except OSError:
        for src, dst in reversed(moves):
            os.rename(dst, src)
        raise
    size = target_archive.stat().st_size
    print(f"Complete offline archive: {size / 2**20:.1f} MiB")
    if size > 650 * 2**20:
        print("Warning: complete offline archive exceeds the 650 MiB target.", file=sys.stderr)


def main():
    command, *args = sys.argv[1:]
    if command == "check-elf":
        return 0 if check_elf(*args) else 1
    if command == "check-output":
        check_output(*args)
    elif command == "assemble":
        assemble(*args[:5], args[5:])
    elif command == "publish":
        publish(*args)
    else:
        raise ValueError(f"Unknown command: {command}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, tarfile.TarError) as error:
        print(f"Error: {error}", file=sys.stderr)
        sys.exit(1)
