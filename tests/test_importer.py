"""Import from other clients. The samples follow the sources and docs named in importer.py."""
import base64
import hashlib
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "gateway"))
import pytest
from cryptography.hazmat.primitives import padding
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from ngpre_gateway import importer
from ngpre_gateway.config import ClientConfig
from ngpre_gateway.crypto import Vault

SECRET = "GeheimesWort"


def read(files, **more):
    return importer.read({k: base64.b64encode(v if isinstance(v, bytes) else v.encode()).decode() for k, v in files.items()}, **more)


def nets(found):
    return {n.name: n for n in found.nets.values()}


def fish_ecb(text, key=b"blowinikey"):
    data = text.encode().ljust(-(-len(text) // 8) * 8, b"\0")
    e = Cipher(importer.Blowfish(key), modes.ECB()).encryptor()
    blob, out = e.update(data), ""
    for i in range(0, len(blob), 8):
        for half in (blob[i + 4:i + 8], blob[i:i + 4]):
            n = int.from_bytes(half, "big")
            out += "".join(importer.FISH64[n >> (6 * k) & 63] for k in range(6))
    return "+OK " + out


def seal_zoitechat(text, user, folder):
    salt, iv = os.urandom(16), os.urandom(16)
    key = hashlib.pbkdf2_hmac("sha256", f"{user}|{folder}".encode(), salt, 300000)
    p = padding.PKCS7(128).padder()
    e = Cipher(algorithms.AES(key), modes.CBC(iv)).encryptor()
    return "enc:" + base64.b64encode(salt + iv + e.update(p.update(text.encode()) + p.finalize()) + e.finalize()).decode()


def test_zoitechat_and_hexchat():
    folder = "/home/anna/.config/zoitechat"
    servlist = f"""v=2.19.1

N=NGpre
I=anna
U=annau
P={seal_zoitechat(SECRET, "anna", folder)}
L=6
E=UTF-8
F=12
D=0
S=irc.ngp.re/+6697
S=alt.ngp.re
C=msg NickServ IDENTIFY zweites
C=msg Bot hallo
C=exec rm -rf /
J=#NGPre.Talk
J=#geheim,{SECRET}

N=Ringe
P={SECRET}
F=2
S=irc.ring.test/6667
S=bnc.ring.test/1337

N=Bund
L=7
F=130
S=irc.bund.test/+6697

N=Mitgeliefert
F=2
S=irc.liste.test
"""
    found = read({"servlist.conf": servlist, "zoitechat.conf": "version = 2.19.1\nirc_nick1 = anna\nirc_user_name = annau\nirc_real_name = Anna A\n",
                  "addon_fishlim.conf": f"[#NGPre.Talk]\nkey={fish_ecb('schluessel')}\nmode=2\n\n[foo~bar!]\nkey=offen\n"}, user="anna", folder=folder)
    n = nets(found)
    assert found.client == "ZoiteChat" and found.identity["nick"] == "anna" and found.identity["realname"] == "Anna A"
    ng = n["NGpre"]
    assert ng.data["servers"] == ["irc.ngp.re:+6697", "alt.ngp.re:+6697"] and ng.data["login"] == "sasl" and ng.password == SECRET
    assert ng.data["channels"] == ["#NGPre.Talk", f"#geheim,{SECRET}"] and ng.data["commands"] == ["msg Bot hallo"] and ng.data["autoconnect"]
    assert any("exec" in x for x in ng.notes) and any("zwei Passw" in x for x in ng.notes)
    assert n["Ringe"].data["servers"] == ["irc.ring.test:+6697", "bnc.ring.test:+1337"] and n["Ringe"].data["login"] == "pass"
    assert "Schlüsselbund" in " ".join(n["Bund"].notes) and not n["Bund"].password
    assert [x.used for x in found.nets.values()] == [True, True, True, False]
    assert found.keys == {"#NGPre.Talk": ("cbc", "schluessel"), "foo[bar]": ("ecb", "offen")}
    # another computer, another folder: say so instead of taking garbage
    other = nets(read({"servlist.conf": servlist}, user="bernd", folder=folder))["NGpre"]
    assert not other.password and any("neu eintragen" in x for x in other.notes)
    assert "Schlüsselbund" not in " ".join(other.notes) and not nets(read({"servlist.conf": servlist}))["NGpre"].password


def test_mirc():
    found = read({
        "mirc.ini": ('[mirc]\nuser=Anna A\nemail=annau@x\nnick=anna\nanick=anna_\nhost=RingSERVER:irc.ring.test:6667GROUP:Ring\n'
                     '[chanfolder]\nn0=#eins,"Ein, Text",,"NGpre",1\nn1=#zwei,,' + SECRET + ',NGpre,1,1\nn2=#drei,"nur so",,NGpre\n').encode("utf-16"),
        "servers.ini": "[servers]\nn0=Random serverSERVER:irc.ngp.re:6667,+6697:nkYg2uaWBjnDx1spA5Rpqg==GROUP:NGpre\n"
                       f"n1=altSERVER:irc.alt.test:+7000:{SECRET}GROUP:Alt\nn2=ListeSERVER:irc.liste.test:6660-6669,7000GROUP:Liste\n",
        "perform.ini": f"[perform]\nn0=NGpre,//msg nickserv identify {SECRET} | /join #vier,#fuenf k4 | //timer 1 0 echo $me\nn1=Alle,/clear\n",
        "blow.ini": f"[FiSH]\nprocess_incoming=1\n[NGpre:#eins]\nkey={fish_ecb('cbc:abc')}\n[#kaputt]\nkey=+OK quatsch\n"})
    n = nets(found)
    ng = n["NGpre"]
    assert found.identity == {"nick": "anna", "nick2": "anna_", "username": "annau", "realname": "Anna A"}
    assert ng.data["servers"] == ["irc.ngp.re:+6697"] and ng.data["channels"] == ["#eins", f"#zwei,{SECRET}", "#vier,k4", "#fuenf"]
    assert ng.data["login"] == "msg_nickserv" and ng.password == SECRET
    assert any("mIRC speichert es verschlüsselt" in x for x in ng.notes) and any("/timer" in x for x in ng.notes)
    assert n["Alt"].password == SECRET and n["Ring"].used and not n["Liste"].used
    assert found.keys == {"#eins": ("cbc", "abc")} and any("#kaputt" in x for x in found.notes) and any("1 Channel-Fav" in x for x in found.notes)


def test_irssi():
    found = read({"config": """
servers = (
  { address = "irc.ngp.re"; chatnet = "NGpre"; port = "6697"; use_tls = "yes"; tls_verify = "no"; autoconnect = "yes"; },  # Kommentar
  { address = "irc.ring.test"; chatnet = "Ring"; port = "6667"; password = "%s"; }
);
chatnets = { NGpre = { type = "IRC"; nick = "anna"; sasl_mechanism = "PLAIN"; sasl_username = "konto"; sasl_password = "a\\"b;c"; autosendcmd = "/^msg Bot hallo;wait 2000"; }; };
channels = ( { name = "#eins"; chatnet = "NGpre"; autojoin = "yes"; password = "k"; }, { name = "#zwei"; chatnet = "NGpre"; autojoin = "no"; } );
settings = { core = { real_name = "Anna A"; user_name = "annau"; nick = "anna"; }; "fe-text" = { actlist_sort = "refnum"; }; };
""" % SECRET, "blow.ini": "[NGpre:foo(x)]\nkey=abc\ncbc=1\n"})
    n = nets(found)["NGpre"]
    assert n.data == {"servers": ["irc.ngp.re:+6697"], "autoconnect": True, "allow_invalid_cert": True, "nick": "anna", "login": "sasl",
                      "user": "konto", "commands": ["msg Bot hallo"], "channels": ["#eins,k"]}
    assert n.password == 'a"b;c' and nets(found)["Ring"].password == SECRET and found.keys == {"foo[x]": ("cbc", "abc")}


def test_weechat():
    irc = """[server_default]
nicks = "anna,anna1"
username = "annau"
[server]
ngpre.addresses = "irc.ngp.re/6697,alt.ngp.re/6697"
ngpre.tls = on
ngpre.sasl_username = "konto"
ngpre.sasl_password = "${sec.data.ngpre}"
ngpre.autoconnect = on
ngpre.autojoin = "#eins,#zwei k1"
ngpre.command = "/msg Bot hallo;/msg nickserv identify x"
ring.addresses = "irc.ring.test/6667"
ring.tls = off
ring.password
"""
    n = nets(read({"irc.conf": irc, "sec.conf": f'[crypt]\n[data]\n__passphrase__ = off\nngpre = "{SECRET}"\n'}))
    assert n["ngpre"].password == SECRET and n["ngpre"].data["channels"] == ["#eins,k1", "#zwei"] and n["ngpre"].data["user"] == "konto"
    assert n["ngpre"].data["nick"] == "anna" and n["ring"].data["servers"] == ["irc.ring.test:+6697"]
    n = nets(read({"irc.conf": irc, "sec.conf": "[data]\n__passphrase__ = on\nngpre = \"00ff\"\n"}))["ngpre"]
    assert "Passphrase" in " ".join(n.notes) and not n.password and n.data["login"] == "sasl"


def test_secrets_stay_secret(tmp_path):
    found = read({"servlist.conf": f"N=Neu\nP=env:NGPRE_PASSWORD\nF=4\nS=irc.neu.test\nJ=#a,{SECRET}\nC=oper anna {SECRET}\nC=msg Q auth anna {SECRET}\n\n"
                                   f"N=ngpre\nP={SECRET}\nF=40\nI=anderer\nS=irc.ngp.re/+6697\nS=zwei.ngp.re/+6697\nJ=#mehr\n",
                  "addon_fishlim.conf": f"[#a]\nkey={SECRET}\n"})
    shown = json.dumps(found.preview({"ngpre"}, {"#a"}))
    assert SECRET not in shown and "NGPRE_PASSWORD" not in shown
    (tmp_path / "client.yaml").write_text("networks: [{name: NGpre, servers: ['irc.ngp.re:+6697'], channels: ['#NGPre.Talk,alt'], password: alt}]")
    config = ClientConfig(tmp_path / "client.yaml", Vault(b"x" * 32))
    config.update({"networks": found.merge(config.data["networks"], {"Neu", "ngpre"}, config.vault.seal_secret)})
    old, new = config.core_networks()
    assert old["name"] == "NGpre" and old["password"] == "alt" and "autoconnect" not in old and "allow_invalid_cert" not in old
    assert old["servers"] == ["irc.ngp.re/+6697", "zwei.ngp.re/+6697"] and old["channels"] == ["#NGPre.Talk,alt", "#mehr"]
    assert new["password"] == "env:NGPRE_PASSWORD" and new["channels"] == [f"#a,{SECRET}"]      # text, not the variable
    text = (tmp_path / "client.yaml").read_text()
    assert SECRET not in text and ",alt" not in text and SECRET not in json.dumps(config.public()).replace(f"#a,{SECRET}", "")
    assert ClientConfig(tmp_path / "client.yaml", Vault(b"x" * 32)).core_networks() == [old, new]


def test_nonsense_is_refused():
    for files in ({}, {"x.txt": "hallo"}, {"servlist.conf": ""}, {"config": "servers = (((((((("}, {"config": "{" * 5000}, {"mirc.ini": b"\xff\xfe\x00"},
                  {"irc.conf": "[server]\n"}):
        with pytest.raises(importer.ImportFailed):
            read(files)
    with pytest.raises(importer.ImportFailed):
        importer.read({"servlist.conf": "kein base64!"})
