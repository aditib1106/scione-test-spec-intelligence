"""Preview restarts respect the local account database and CLI operations."""

import json
import runpy
from pathlib import Path
from unittest.mock import patch

import pytest

from scione.auth.passwords import verify_password
from scione.auth.store import AuthStore
from scione.cli import main as cli
from scione.config import Settings

SCRIPT = Path(__file__).resolve().parents[2] / "scripts/serve_trial.py"
preview = runpy.run_path(str(SCRIPT))["main"]


def test_preview_uses_local_accounts_after_cli_reset_and_rename(tmp_path, monkeypatch, capsys):
    monkeypatch.chdir(tmp_path.resolve())
    root = Path("preview")
    args = ["--workspace-dir", str(root), "--setup-only"]
    # Simulate hosted settings in the developer's environment.
    monkeypatch.setenv("SCIONE_ENVIRONMENT", "production")
    monkeypatch.setenv("SCIONE_AUTH_ENABLED", "true")
    monkeypatch.setenv("SCIONE_DATABASE_URL", "sqlite:///other.sqlite3")
    monkeypatch.setenv("SCIONE_AUTH_DATABASE_URL", "sqlite:///other-auth.sqlite3")
    monkeypatch.setenv("SCIONE_BOOTSTRAP_ACCOUNTS", "invalid in the preview")
    preview(args)
    credentials = root / "private/account-credentials.json"
    initial = json.loads(credentials.read_text())
    assert {row["username"] for row in initial} == {"admin", "lab1", "lab1staff", "lab2"}

    with monkeypatch.context() as local:
        local.setenv("SCIONE_ENVIRONMENT", "development")
        local.setenv("SCIONE_WORKSPACE_DIR", str(root))
        local.setenv("SCIONE_DATABASE_URL", "sqlite:///preview/auth.sqlite3")
        local.setenv("SCIONE_AUTH_DATABASE_URL", "sqlite:///preview/auth.sqlite3")
        with patch(
            "scione.auth.accounts_cli.subprocess.check_output", side_effect=FileNotFoundError
        ):
            assert cli(["accounts", "reset-password", "--username", "lab1"]) == 0
        assert cli(["accounts", "rename", "--username", "lab2", "--new-username", "lab3"]) == 0

    updated = json.loads(credentials.read_text())
    reset = next(row for row in updated if row["username"] == "lab1")
    preview(args)
    assert json.loads(credentials.read_text()) == updated
    store = AuthStore(
        Settings(
            scione_environment="development",
            scione_workspace_dir=root,
            scione_auth_database_url=None,
            scione_database_url=None,
        )
    )
    try:
        assert store.user_by_username("lab2") is None
        assert store.user_by_username("lab3") is not None
        assert verify_password(reset["password"], store.user_by_username("lab1")["password_hash"])
    finally:
        store.close()
    assert not Path("other.sqlite3").exists()
    assert not Path("other-auth.sqlite3").exists()
    output = capsys.readouterr().out
    assert all(row["password"] not in output for row in initial + updated)


def test_interrupted_preview_bootstrap_reuses_initial_logins(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path.resolve())
    args = ["--workspace-dir", "preview", "--setup-only"]
    credentials = Path("preview/private/account-credentials.json")
    with patch.object(AuthStore, "create_user", side_effect=RuntimeError("interrupted")):
        with pytest.raises(RuntimeError, match="interrupted"):
            preview(args)
    initial = credentials.read_bytes()
    assert Path("preview/auth.sqlite3").is_file()
    preview(args)
    assert credentials.read_bytes() == initial
    credentials.unlink()
    preview(args)
    assert not credentials.exists()
