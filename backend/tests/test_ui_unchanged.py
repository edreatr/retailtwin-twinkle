"""Decision 8: the current UI does not change. These files must be identical to the Phase 4 base commit."""
import subprocess
from pathlib import Path

import pytest

BASE = "3283b96"
IMPORT_END = "21d1858"  # last commit of the import work; later branches (PLAN-2D) may edit Inspector/ui
FROZEN = ["frontend/src/index.css", "frontend/src/editor/Inspector.tsx", "frontend/src/editor/ToolPanel.tsx",
          "frontend/src/components/AppShell.tsx", "frontend/src/components/ui"]
ROOT = Path(__file__).resolve().parents[2]


def test_frozen_ui_files_unchanged():
    try:
        out = subprocess.run(["git", "diff", "--name-only", BASE, IMPORT_END, "--", *FROZEN], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    except (FileNotFoundError, subprocess.CalledProcessError):
        pytest.skip("git or the base commit is not available")
    assert out.strip() == "", f"decision 8: UI files changed:\n{out}"


BRANCH_BASE = "bf42c35"  # PLAN-2D section 6: the 2D-plan branch must not touch these
BRANCH_FROZEN = ["frontend/src/index.css", "frontend/src/editor/ToolPanel.tsx",
                 "frontend/src/components/AppShell.tsx", "frontend/src/editor/Scene3D.tsx"]


BRANCH_END = "cb5a880"  # merge of the 2D-plan branch; PLAN-3 then edits Scene3D for 3D editing


def test_2d_branch_frozen_files_unchanged():
    try:
        out = subprocess.run(["git", "diff", "--name-only", BRANCH_BASE, BRANCH_END, "--", *BRANCH_FROZEN], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    except (FileNotFoundError, subprocess.CalledProcessError):
        pytest.skip("git or the base commit is not available")
    assert out.strip() == "", f"PLAN-2D: frozen files changed:\n{out}"


PLAN3_BASE = "c07a085"  # PLAN-3 section 6: no new panels, colours or fonts
PLAN3_FROZEN = ["frontend/src/index.css", "frontend/src/components/AppShell.tsx", "frontend/src/components/ui"]
PLAN3_END = "85acefa"  # end of round 7; PLAN-8 decision 7 restyles every switch (glass) in ui/ and index.css


def test_plan3_look_files_unchanged():
    try:
        out = subprocess.run(["git", "diff", "--name-only", PLAN3_BASE, PLAN3_END, "--", *PLAN3_FROZEN], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    except (FileNotFoundError, subprocess.CalledProcessError):
        pytest.skip("git or the base commit is not available")
    assert out.strip() == "", f"PLAN-3: look files changed:\n{out}"
