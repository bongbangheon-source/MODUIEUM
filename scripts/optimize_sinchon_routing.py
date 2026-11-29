"""Run the bounded local optimizer against the same TypeScript routing engine as the app."""
from pathlib import Path
import subprocess


def main():
    root = Path(__file__).resolve().parents[1]
    return subprocess.call(["node", str(root / "scripts/optimize_sinchon_routing.mjs")], cwd=root)


if __name__ == "__main__":
    raise SystemExit(main())
