"""Menus from YAML."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "gateway"))
import pytest
from ngpre_gateway.menus import add_menus, load_menus  # noqa: E402


def write(folder, name, text):
    folder.mkdir(exist_ok=True)
    (folder / name).write_text(text, "utf-8")


def test_shipped_menus_hold_only_normal_commands(tmp_path):
    result = load_menus(tmp_path / "menus")
    assert not result["errors"]
    assert [b["label"] for b in result["menus"][0]["items"]] == ["Patrick-Star", "N3wsB0t"]
    text = str(result).lower()
    for word in ("addpre", "nuke", "delpre", "addnews", "delnews", "oper", "chanserv", "nickserv", "#ngpre.admin", "!quit"):
        assert word not in text, word


def test_own_files_replace_add_and_switch_off(tmp_path):
    shipped, own = tmp_path / "s", tmp_path / "o"
    write(shipped, "10-a.yaml", "menu: Bots\nitems: [{label: A, nicks: [a], items: [{label: eins, cmd: '!eins'}]}]")
    write(shipped, "20-b.yaml", "menu: Weg\nitems: [{label: x, cmd: x}]")
    write(own, "20-b.yaml", "# aus")
    write(own, "30-c.yaml", "menu: Bots\nitems: [{label: A, items: [{label: zwei, cmd: '!zwei'}]}, '-', {label: B, cmd: '!b'}]")
    result = load_menus(own, shipped)
    assert result == {"errors": [], "menus": [{"menu": "Bots", "where": ["bar"], "items": [
        {"label": "A", "nicks": ["a"], "items": [{"label": "eins", "cmd": "!eins"}, {"label": "zwei", "cmd": "!zwei"}]},
        "-", {"label": "B", "cmd": "!b"}]}]}


def test_menus_from_the_app_are_checked_first(tmp_path):
    good = "menu: Gut\nitems: [{label: a, cmd: '/a'}]"
    for bad in ({"a.yaml": good, "../b.yaml": good}, {"a.yaml": good, "b.yaml": "menu: ["}, {"a.yaml": good, "b.yaml": 1}):
        with pytest.raises(ValueError):
            add_menus(tmp_path / "m", bad)
        assert not (tmp_path / "m").exists()
    add_menus(tmp_path / "m", {"a.yaml": good})
    assert load_menus(tmp_path / "m", tmp_path / "leer")["menus"][0]["menu"] == "Gut"


def test_bad_files_are_skipped_with_a_reason(tmp_path):
    own = tmp_path / "o"
    write(own, "1.yaml", "menu: [")
    write(own, "2.yaml", "menu: X\nitems: [{label: a, cmd: \"zwei\\nzeilen\"}]")
    write(own, "3.yaml", "menu: X\nitems: &a [{label: a, items: *a}]")
    write(own, "4.yaml", "menu: X\nwhere: [bar, dach]\nitems: []")
    write(own, "5.yaml", "menu: Gut\nitems: [{label: a, cmd: '/a'}]")
    result = load_menus(own, tmp_path / "leer")
    assert [m["menu"] for m in result["menus"]] == ["Gut"]
    assert [e.split(":")[0] for e in result["errors"]] == ["1.yaml", "2.yaml", "3.yaml", "4.yaml"]
