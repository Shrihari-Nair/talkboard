import re
import shutil
import subprocess
from pathlib import Path

import pytest

from samples import UI, repeated, template
from studio.engine.export.react import export

STUDIO = Path(__file__).parents[2] / "frontend" / "studio"
SNAPSHOTS = Path(__file__).parent / "snapshots"
CONFIG = '{"compilerOptions":{"strict":true,"noEmit":true,"jsx":"react-jsx","module":"esnext","moduleResolution":"bundler","target":"es2022","lib":["es2022","dom"],"types":["react"],"noUncheckedSideEffectImports":false,"skipLibCheck":true},"include":["**/*.tsx","**/*.ts"]}'


def test_same_document_gives_the_same_files_and_matches_the_snapshots():
    SNAPSHOTS.mkdir(exist_ok=True)
    for name, make in UI.items():
        tsx = export(make())["Screen.tsx"]
        assert tsx == export(make())["Screen.tsx"]
        saved = SNAPSHOTS / f"{name}.tsx.txt"
        if not saved.exists():  # delete a snapshot to accept a new one
            saved.write_text(tsx, "utf-8")
        assert saved.read_text("utf-8") == tsx, name


def test_twenty_samples_compile_under_strict():
    if not (STUDIO / "node_modules").exists():
        pytest.skip("run npm ci in frontend/studio first")
    out = STUDIO / "node_modules" / ".export-check"  # inside node_modules, so that react is found
    shutil.rmtree(out, ignore_errors=True)
    for name, make in UI.items():
        for path, text in export(make()).items():
            file = out / name / path
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text(text, "utf-8")
    (out / "tsconfig.json").write_text(CONFIG)
    assert len(UI) == 20
    done = subprocess.run([STUDIO / "node_modules/.bin/tsc", "-p", out], capture_output=True, text=True)
    assert done.returncode == 0, done.stdout[:3000]


def test_no_node_ids_or_editor_code():
    text = "".join(v for k, v in export(template("ui", "login")).items() if not k.endswith("css"))
    assert not re.search(r"data-id|a2ui|sign_in|\bforgot\b", text)


def test_three_alike_become_one_component():
    tsx = export(repeated())["Screen.tsx"]
    assert tsx.count("function CardItem(") == 1 and tsx.count("<CardItem") == 3 and tsx.count("<Card ") == 1
    assert 'text={"Two & a half"}' in tsx and 'elevation: CardProps["elevation"]' in tsx


def test_only_used_components_are_shipped():
    files = export(template("ui", "login"))
    assert "kit/AppBar.tsx" not in files and "kit/Button.tsx" in files
    assert '"google"' in files["kit/icons.ts"] and '"pizza"' not in files["kit/icons.ts"]
