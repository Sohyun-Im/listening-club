"""Load the local atlas environment without executing shell code."""
import os
from pathlib import Path
import re
import stat


def load(path: Path):
    if not path.is_file():
        return
    with path.open() as stream:
        if stat.S_IMODE(os.fstat(stream.fileno()).st_mode) & 0o077:
            raise ValueError(f"Restrict {path.name} to owner access with chmod 600.")
        for number, raw in enumerate(stream, 1):
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            name, equal, value = line.partition("=")
            name, value = name.strip(), value.strip()
            if not equal or not re.fullmatch(r"[A-Z_][A-Z0-9_]*", name):
                raise ValueError(f"Invalid environment setting on line {number}.")
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            if value:
                os.environ.setdefault(name, value)
