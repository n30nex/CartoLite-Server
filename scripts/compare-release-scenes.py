"""Build a self-contained review of synthetic desktop scenes in Actions."""
import base64
import hashlib
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

SCENES = [f"{panel}-{view}.png" for view in ("map", "netgraph", "terminal")
          for panel in ("controls", "find")]


def size(data):
    if not data.startswith(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR"):
        raise ValueError("Expected PNG capture")
    return struct.unpack(">II", data[16:24])


def compare(before, after):
    a, b = before.read_bytes(), after.read_bytes()
    width, height = size(a)
    if size(b) != (width, height):
        raise ValueError(f"Viewport changed for {before.name}")
    result = "identical files" if a == b else "changed files"
    if a != b and shutil.which("compare"):
        diff = subprocess.run(["compare", "-metric", "AE", "-fuzz", "4%",
                               str(before), str(after), "null:"],
                              capture_output=True, text=True, timeout=30)
        if diff.returncode not in (0, 1):
            raise RuntimeError(diff.stderr)
        changed = float(diff.stderr.strip().split()[0])
        result = f"{changed / (width * height):.2%} of pixels changed above 4% tolerance"
    caption = f"{before.stem} · {width} × {height} · {result}"
    print(caption)
    images = "".join(f'<img alt="{label} {before.stem}" src="data:image/png;base64,{base64.b64encode(data).decode()}">'
                     for data, label in [(a, "Before"), (b, "After")])
    return f"<h2>{caption}</h2><div>{images}</div>"


def review(repo, tag, digest):
    output = Path("web/release-comparison")
    output.mkdir(exist_ok=True)
    html = ('<!doctype html><html lang="en"><meta charset="utf-8"><title>CartoLite release review</title>'
            '<style>body{background:#071320;color:#deebf6;font:16px system-ui;margin:2vw}'
            'div{display:grid;grid-template-columns:1fr 1fr;gap:1vw}img{width:100%}h2{font-size:1rem}</style>'
            f'<h1>CartoLite · {tag} on the left, current build on the right</h1>'
            '<p>Synthetic desktop scenes. Animation timing can affect pixel counts.</p>')
    with tempfile.TemporaryDirectory() as tmp:
        files = ["VISUALS-SHA256SUMS", *SCENES]
        subprocess.run(["gh", "release", "download", tag, "--repo", repo, "--dir", tmp,
                        *[f"--pattern={name}" for name in files]], check=True, timeout=120)
        sums = (Path(tmp) / files[0]).read_bytes()
        if hashlib.sha256(sums).hexdigest() != digest:
            raise ValueError("Baseline manifest changed")
        expected = dict(line.split()[::-1] for line in sums.decode().splitlines())
        for name in SCENES:
            before = Path(tmp) / name
            if hashlib.sha256(before.read_bytes()).hexdigest() != expected[name]:
                raise ValueError(f"Baseline mismatch for {name}")
            after, = Path("web/polish-test-results").glob(f"*-desktop/{name}")
            html += compare(before, after)
    (output / "review.html").write_text(html + "</html>", encoding="utf-8")


if __name__ == "__main__":
    review(*sys.argv[1:])
