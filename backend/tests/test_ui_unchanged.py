"""Decision 8: the current UI does not change. These files must be identical to the Phase 4 base commit."""
import subprocess
from pathlib import Path

import pytest

BASE = "3283b96"
FROZEN = ["frontend/src/index.css", "frontend/src/editor/Inspector.tsx", "frontend/src/editor/ToolPanel.tsx",
          "frontend/src/components/AppShell.tsx", "frontend/src/components/ui"]
ROOT = Path(__file__).resolve().parents[2]


def test_frozen_ui_files_unchanged():
    try:
        out = subprocess.run(["git", "diff", "--name-only", BASE, "--", *FROZEN], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    except (FileNotFoundError, subprocess.CalledProcessError):
        pytest.skip("git or the base commit is not available")
    assert out.strip() == "", f"decision 8: UI files changed:\n{out}"
