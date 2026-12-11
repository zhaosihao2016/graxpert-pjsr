#!/usr/bin/env python3
"""Joins the parts of GraXpertBridge.js, checks it, and writes the script.

    python build.py

The parts are joined in PARTS order with a single newline between them, which
is exactly how the file was produced by hand; the result is then parsed by
node (with #feature-id and #feature-info commented out, they are PJSR only)
and the top level declarations are checked for duplicates.
"""

import io
import os
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.abspath(__file__))
PARTS = ["head.js", "mid.js", "ops.js", "tools.js",
         "ui_pipeline.js", "ui_core.js", "ui_dialog.js", "main.js"]
OUT = "GraXpertBridge.js"

def main():
    chunks = []
    for name in PARTS:
        path = os.path.join(ROOT, "parts", name)
        if not os.path.isfile(path):
            sys.exit("missing part: " + path)
        with io.open(path, "r", encoding="utf-8", newline="") as f:
            chunks.append(f.read())
    text = "\n".join(chunks)

    decls = [m.group(1) for m in re.finditer(
        r"^(?:var|function|const|let)\s+([A-Za-z_$][\w$]*)", text, re.M)]
    seen, dupes = set(), []
    for d in decls:
        if d in seen and d not in dupes:
            dupes.append(d)
        seen.add(d)
    if dupes:
        sys.exit("duplicate top level declarations: " + ", ".join(dupes))

    node = shutil.which("node")
    if node:
        check = "\n".join(l for l in text.split("\n") if not l.startswith("#feature-"))
        fd, tmp = tempfile.mkstemp(suffix=".js")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                f.write(check)
            r = subprocess.run([node, "--check", tmp], capture_output=True, text=True)
            if r.returncode != 0:
                sys.exit("syntax error:\n" + r.stderr)
        finally:
            os.remove(tmp)
    else:
        print("node not found, syntax check skipped")

    out = os.path.join(ROOT, OUT)
    with io.open(out, "w", encoding="utf-8", newline="") as f:
        f.write(text)
    print("wrote %s, %d bytes, %d top level declarations" % (OUT, len(text.encode("utf-8")), len(decls)))

if __name__ == "__main__":
    main()
