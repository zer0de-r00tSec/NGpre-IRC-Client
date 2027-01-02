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
    # a request must be visible, so it opens a window
    replace(fish / "plugin_zoitechat.c",
            "    sender = irc_prefix_get_nick(prefix);\n    query_ctx = find_context_on_network(sender);\n",
            "    sender = irc_prefix_get_nick(prefix);\n"
            "    if (irc_nick_cmp(sender, zoitechat_get_info(ph, \"nick\")) == 0) {\n"
            "        /* NGpre: our own notice, repeated by the server or a BNC. Taking it for a request\n"
            "         * would store a key for ourselves and garble every private message. */\n"
            "        gboolean keyx = g_str_has_prefix(dh_message, \":DH1080_\");\n"
            "        g_free(sender);\n"
            "        return keyx ? ZOITECHAT_EAT_ALL : ZOITECHAT_EAT_NONE;\n"
            "    }\n"
            "    query_ctx = find_context_on_network(sender);\n"
            "    if (!query_ctx && !strcmp(dh_message, \":DH1080_INIT\")) {\n"
            "        zoitechat_commandf(ph, \"QUERY -nofocus %s\", sender);\n"
            "        query_ctx = find_context_on_network(sender);\n"
            "    }\n")
    # its key manager menu needs GTK; the app has its own window
    for line in ('"MENU ADD \\"Window/FiSHLiM Key Manager\\" \\"FISHLIM\\""', '"MENU ADD \\"$NICK/FiSHLiM Key Manager\\" \\"FISHLIM %s\\""',
                 '"MENU DEL \\"Window/FiSHLiM Key Manager\\""', '"MENU DEL \\"$NICK/FiSHLiM Key Manager\\""'):
        replace(fish / "plugin_zoitechat.c", f"    zoitechat_command(ph, {line});\n", "")
    # a private message to us is always encrypted with the sender's key
    replace(fish / "plugin_zoitechat.c",
            "    decrypted = decrypt_raw_message(raw_message, recipient);\n    if (decrypted == NULL) {",
            "    decrypted = irc_nick_cmp(recipient, zoitechat_get_info(ph, \"nick\")) == 0 ? NULL\n"
            "        : decrypt_raw_message(raw_message, recipient);\n    if (decrypted == NULL) {")
    left = (fish / "plugin_zoitechat.c").read_text(encoding="utf-8")
    if "gtk_" in left or "Gtk" in left:
        sys.exit("fishlim still uses GTK after patching")

    # 4. no echo-message: the core and FiSH already show what you send, the server's copy would double it
    replace(src / "src/common/inbound.c", '\t"message-tags",\n\t"echo-message",\n', '\t"message-tags",\n')

    # 5. this is a fork with its own name; PACKAGE_VERSION stays, scripts compare it
    name = f"NGpre-IRC-Client {(here / 'VERSION').read_text().strip()}"
    ctcp = src / "src/common/ctcp.c"
    replace(ctcp, 'VERSION ZoiteChat "PACKAGE_VERSION" [x%d]', f"VERSION {name} [x%d]")
    replace(ctcp, 'VERSION ZoiteChat "PACKAGE_VERSION" / %s', f"VERSION {name} / %s")
    replace(src / "plugins/sysinfo/sysinfo.c", 'out = g_strdup_printf ("ZoiteChat %s", ver);',
            f'(void) ver;\n\t\tout = g_strdup ("{name}");')
    replace(src / "src/common/zoitechat.c", "CMD echo ZoiteChat %v %m", f"CMD echo {name} %m")
    replace(src / "src/common/text.c", 'CA_PROP_APPLICATION_NAME, "ZoiteChat"', 'CA_PROP_APPLICATION_NAME, "NGpre-IRC-Client"')
    # on exit every plugin says goodbye, and after a restart that line looks as if FiSH were off
    plugin = src / "src/common/plugin.c"
    replace(plugin, "plugin_kill_all (void)\n{\n\tGSList *list, *next;\n\tzoitechat_plugin *pl;\n",
            "plugin_kill_all (void)\n{\n\tGSList *list, *next;\n\tzoitechat_plugin *pl;\n\n\tplugins_quiet = TRUE;\n")
    replace(plugin, "void\nplugin_kill_all (void)", "static gboolean plugins_quiet = FALSE;\n\nvoid\nplugin_kill_all (void)")
    replace(plugin, "zoitechat_print (zoitechat_plugin *ph, const char *text)\n{\n",
            "zoitechat_print (zoitechat_plugin *ph, const char *text)\n{\n\tif (plugins_quiet)\n\t\treturn;\n")
    # the app colours lines by what they are: tell the front end which text event a line comes from
    text = src / "src/common/text.c"
    replace(text, "\tdisplay_event (sess, index, word, stripcolor_args, timestamp);",
            "\tngpre_event = te[index].name;\n\tdisplay_event (sess, index, word, stripcolor_args, timestamp);\n\tngpre_event = NULL;")
    replace(text, "static void\ndisplay_event_string (", "const char *ngpre_event = NULL;\n\nstatic void\ndisplay_event_string (")
    # the message of the day keeps its own colours instead of being blue from end to end
    replace(src / "src/common/textevents.in", "XP_TE_MOTD\npevt_servertext_help\n%C02*%O$t%C02$1%O\n",
            "XP_TE_MOTD\npevt_servertext_help\n%C02*%O$t$1\n")
    help_texts = src / "src/common/outbound.c"
    replace(help_texts, "exports ZoiteChat settings", "exports NGpre-IRC-Client settings")
    replace(help_texts, "send raw data to ZoiteChat", "send raw data to NGpre-IRC-Client")


if __name__ == "__main__":
    main()
