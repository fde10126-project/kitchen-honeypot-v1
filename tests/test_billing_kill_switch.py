"""預算超支自動停用計費：只有花費超過預算才動作；模擬模式不會真的停用。"""
import base64
import importlib.util
import json
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "kill_switch", Path(__file__).resolve().parent.parent / "deploy" / "billing-kill-switch" / "main.py")
kill_switch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(kill_switch)


def message(**payload):
    return base64.b64encode(json.dumps(payload).encode()).decode()


def test_under_budget_does_nothing():
    assert kill_switch.should_stop({"costAmount": 30, "budgetAmount": 150})[0] is False
    assert kill_switch.should_stop({"costAmount": 150, "budgetAmount": 150})[0] is False


def test_over_budget_stops():
    assert kill_switch.should_stop({"costAmount": 150.5, "budgetAmount": 150})[0] is True


def test_bad_message_ignored():
    assert kill_switch.should_stop({"budgetAmount": 150})[0] is False


def test_dry_run_never_calls_billing(monkeypatch):
    monkeypatch.setenv("DRY_RUN", "1")
    monkeypatch.setattr(kill_switch, "disable_billing", lambda p: (_ for _ in ()).throw(AssertionError("called")))
    assert "模擬" in kill_switch.handle(message(costAmount=200, budgetAmount=150))


def test_live_calls_billing(monkeypatch):
    monkeypatch.setenv("DRY_RUN", "0")
    monkeypatch.setenv("TARGET_PROJECT_ID", "demo")
    called = []
    monkeypatch.setattr(kill_switch, "disable_billing", lambda p: called.append(p) or "已停用")
    assert "已停用" in kill_switch.handle(message(costAmount=200, budgetAmount=150))
    assert called == ["demo"]
