"""Package the approved public inputs after a successful exchange run."""

import hashlib
import subprocess
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_STORED, ZipFile, ZipInfo


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def pack(node, discovery):
    replay = Path("dist/untp-offline.mjs")
    observed = subprocess.check_output([node, str(replay), "--json"])
    if observed != Path("fixtures/offline-results.json").read_bytes():
        raise ValueError("Portable replay differs from the recorded exchange")

    # Use an explicit list. Never archive a working directory, npm cache, operator
    # configuration, private key, fresh delivery or unfiltered suite output.
    files = {
        "README.md": Path("evidence-guide.md").read_bytes(),
        "LICENSE": Path("../../LICENSE").read_bytes(),
        "NOTICE": Path("../../NOTICE").read_bytes(),
        "untp-offline.mjs": replay.read_bytes(),
        "offline-results.json": observed,
        "discovery-results.json": discovery.read_bytes(),
    }
    for name in ["discovery.json", "compatibility.json", "graph-results.json"]:
        files[name] = (Path("fixtures") / name).read_bytes()
    sums = "".join(f"{sha256(data)}  {name}\n" for name, data in sorted(files.items()))
    files["SHA256SUMS"] = sums.encode()

    target = Path("dist/untp-evidence.zip")
    with NamedTemporaryFile(dir=target.parent, delete=False) as out:
        temp = Path(out.name)
    try:
        with ZipFile(temp, "w", compression=ZIP_STORED) as archive:
            for name, data in sorted(files.items()):
                item = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
                item.create_system = 3
                item.external_attr = 0o100644 << 16
                archive.writestr(item, data)
        temp.replace(target)
    finally:
        temp.unlink(missing_ok=True)
    print(f"{sha256(target.read_bytes())}  {target}")


if __name__ == "__main__":
    pack(sys.argv[1], Path(sys.argv[2]))
