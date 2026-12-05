"""Write a reproducible, data-only ZIP from the assembled implementer bundle."""

import argparse
import hashlib
import json
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_STORED, ZipFile, ZipInfo


def digest(data):
    return hashlib.sha256(data).hexdigest()


def pack(bundle, destination):
    manifest_name = "bundle-manifest.json"
    manifest = json.loads((bundle / manifest_name).read_bytes())
    files = {}
    for path in bundle.rglob("*"):
        if path.is_symlink():
            raise ValueError(f"Unexpected symbolic link: {path}")
        if path.is_file():
            files[path.relative_to(bundle).as_posix()] = path.read_bytes()
    del files[manifest_name]
    if files.keys() != manifest["files"].keys():
        raise ValueError("Bundle members differ from the implementer manifest")
    for name, data in files.items():
        if manifest["files"][name] != {"bytes": len(data), "sha256": digest(data)}:
            raise ValueError(f"Bundle member differs from its recorded bytes: {name}")

    edition = json.loads(files["docs/implement/editions/v1-candidate/edition.json"])
    pinned_files = [
        name for name in sorted(files)
        if name == "GOVERNANCE.md" or name.startswith(("spec/", "contracts/", "fixtures/"))
    ]
    pins = "".join(f"{digest(files[name])}  {name}\n" for name in pinned_files)
    if digest(pins.encode("utf-8")) != edition["normativeFilesSha256"]:
        raise ValueError("Normative files differ from the pinned edition")
    if manifest["releaseSetSha256"] != edition["releaseSetSha256"]:
        raise ValueError("Release set differs from the pinned edition")

    # These three fields describe a build invocation. The edition identifies
    # the normative source and hashes the presentation supplied alongside it.
    for field in ("assembledAt", "sourceRevision", "sourceState"):
        del manifest[field]
    manifest["normativeSourceRevision"] = edition["normativeSourceRevision"]
    files[manifest_name] = (json.dumps(manifest, indent=2, ensure_ascii=False, sort_keys=True) + "\n").encode("utf-8")

    # Stored ZIP entries avoid compressor-version differences. Fixed metadata
    # makes the result independent of the checkout time, OS and file modes.
    with NamedTemporaryFile(dir=destination.parent, delete=False) as tmp:
        temporary = Path(tmp.name)
    try:
        with ZipFile(temporary, "w") as archive:
            for name in sorted(files):
                info = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                archive.writestr(info, files[name], compress_type=ZIP_STORED)
        temporary.replace(destination)
    finally:
        temporary.unlink(missing_ok=True)
    print(f"{digest(destination.read_bytes())}  {destination.name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path, help="Extracted directory produced by scripts/implementer-bundle.mjs")
    parser.add_argument("destination", type=Path, help="Output ZIP file, outside the supplied bundle")
    args = parser.parse_args()
    if args.bundle.resolve() in [args.destination.resolve(), *args.destination.resolve().parents]:
        parser.error("Choose an output path outside the implementer bundle")
    pack(args.bundle, args.destination)
