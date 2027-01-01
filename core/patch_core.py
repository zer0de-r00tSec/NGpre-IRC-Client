#!/usr/bin/env python3
"""Prepare a ZoiteChat source tree for the headless build.

Usage: patch_core.py <zoitechat-source>

Every change names the text it expects. If a newer ZoiteChat differs there,
the build stops instead of silently losing a change such as mandatory TLS.
"""
import shutil
import sys
from pathlib import Path


def replace(path: Path, old: str, new: str) -> None:
    text = path.read_text(encoding="utf-8")
    if text.count(old) != 1:
        sys.exit(f"{path}: expected exactly one match for {old[:60]!r}, found {text.count(old)}")
    path.write_text(text.replace(old, new), encoding="utf-8")


def cut(path: Path, start: str, end: str, new: str) -> None:
    text = path.read_text(encoding="utf-8")
    if text.count(start) != 1 or end not in text[text.index(start):]:
        sys.exit(f"{path}: cannot find the block {start[:60]!r}")
    a = text.index(start)
    b = text.index(end, a)
    path.write_text(text[:a] + new + text[b:], encoding="utf-8")


def main() -> None:
    src = Path(sys.argv[1])
    here = Path(__file__).resolve().parent

    # 1. the new frontend
    shutil.copytree(here / "fe-headless", src / "src/fe-headless", dirs_exist_ok=True)
    with (src / "src/meson.build").open("a", encoding="utf-8") as fh:
        fh.write("\nsubdir('fe-headless')\n")

    # 2. TLS is mandatory: every connect, reconnect and /server goes through here
    replace(src / "src/common/server.c",
            "\tif (!hostname[0])\n\t\treturn;\n\n\tsafe_strcpy (serv->sts_host,",
            "\tif (!hostname[0])\n\t\treturn;\n\n"
            "\tserv->use_ssl = TRUE;\t/* NGpre: never without TLS */\n\n"
            "\tsafe_strcpy (serv->sts_host,")

    # 3. FiSH without its GTK window, and with a real keystore password
    fish = src / "plugins/fishlim"
    replace(fish / "meson.build", "gtk_dep, ", "")
    replace(fish / "plugin_zoitechat.c", "#include <gtk/gtk.h>\n", "")
    text = (fish / "plugin_zoitechat.c").read_text(encoding="utf-8")
    text = "".join(line for line in text.splitlines(True)
                   if not line.startswith(("static GtkWidget *fishlim_", "static GtkListStore *fishlim_")))
    (fish / "plugin_zoitechat.c").write_text(text, encoding="utf-8")
    cut(fish / "plugin_zoitechat.c",
        "static const char *fishlim_gui_target(void) {",
        "/**\n * Command handler for /setkey",
        '''/* NGpre: /fishlim lists the stored keys (never the keys themselves) */
static int handle_fishlim(char *word[], char *word_eol[], void *userdata) {
    gsize length = 0, i;
    gchar **targets = keystore_get_targets(&length);

    zoitechat_printf(ph, "FiSH keys: %d\\n", (int) length);
    for (i = 0; targets && i < length; i++) {
        enum fish_mode mode;
        char *key = keystore_get_key(targets[i], &mode);
        zoitechat_printf(ph, "  %s (%s)%s\\n", targets[i], fish_modes[mode], key ? "" : " unreadable");
        g_free(key);
    }
    g_strfreev(targets);
    return ZOITECHAT_EAT_ZOITECHAT;
}

''')
    replace(fish / "plugin_zoitechat.c",
            "    if (fishlim_dialog)\n        gtk_widget_destroy(fishlim_dialog);\n", "")
    replace(fish / "keystore.c",
            "    return (keystore_password != NULL ?",
            '    const char *env = g_getenv("NGPRE_FISH_PASSWORD");\n'
            "    if (env && *env)\n        return env;\n"
            "    return (keystore_password != NULL ?")
    left = (fish / "plugin_zoitechat.c").read_text(encoding="utf-8")
    if "gtk_" in left or "Gtk" in left:
        sys.exit("fishlim still uses GTK after patching")


if __name__ == "__main__":
    main()
