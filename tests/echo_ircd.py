"""A tiny IRC server that, like UnrealIRCd and InspIRCd, repeats your own messages to you (echo-message)."""
import socket
import ssl
import threading

CAPS = "echo-message message-tags server-time multi-prefix userhost-in-names away-notify"


class EchoIrcd:
    def __init__(self, port, cert, key):
        self.users, self.chans, self.lock = {}, {}, threading.Lock()
        self.log = []
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(cert, key)
        self.ctx, self.listen = ctx, socket.create_server(("127.0.0.1", port))
        threading.Thread(target=self.accept, daemon=True).start()

    def accept(self):
        while True:
            try:
                raw, _ = self.listen.accept()
            except OSError:
                return
            threading.Thread(target=self.client, args=(raw,), daemon=True).start()

    def client(self, raw):
        try:
            sock = self.ctx.wrap_socket(raw, server_side=True)
        except OSError:
            return
        me = {"sock": sock, "nick": "*", "caps": set(), "lock": threading.Lock()}
        try:
            for data in sock.makefile("rb"):
                line = data.decode("utf-8", "replace").rstrip("\r\n")
                with self.lock:
                    self.log.append((me["nick"], line))
                    self.handle(me, line)
        except OSError:
            pass
        with self.lock:
            self.users.pop(me["nick"].lower(), None)
            for members in self.chans.values():
                members[:] = [m for m in members if m is not me]

    @staticmethod
    def send(user, line):
        with user["lock"]:
            user["sock"].sendall(line.encode() + b"\r\n")

    def handle(self, me, line):
        if line.startswith("@"):
            line = line.split(" ", 1)[1]
        head, _, tail = line.partition(" :")
        cmd, *args = head.split()
        if tail or line.endswith(" :"):
            args.append(tail)
        cmd, nick = cmd.upper(), me["nick"]
        mask = f"{nick}!{nick}@test.local"

        def num(code, text):
            self.send(me, f":irc.echo {code} {me['nick']} {text}")
        if cmd == "CAP":
            if args[0] == "LS":
                me["wait"] = True
                self.send(me, f":irc.echo CAP * LS :{CAPS}")
            elif args[0] == "REQ":
                me["caps"] |= set(args[1].split())
                self.send(me, f":irc.echo CAP * ACK :{args[1]}")
            elif args[0] == "END":
                me["wait"] = False
                self.welcome(me, num)
        elif cmd == "NICK":
            me["nick"] = args[0]
            self.users[args[0].lower()] = me
            self.welcome(me, num)
        elif cmd == "USER":
            me["user"] = True
            self.welcome(me, num)
        elif cmd == "PING":
            self.send(me, f":irc.echo PONG irc.echo :{args[0]}")
        elif cmd == "JOIN":
            members = self.chans.setdefault(args[0].lower(), [])
            members.append(me)
            for user in members:
                self.send(user, f":{mask} JOIN {args[0]}")
            names = " ".join(("@" if u is members[0] else "") + f"{u['nick']}!{u['nick']}@test.local" for u in members)
            num(353, f"= {args[0]} :{names}")
            num(366, f"{args[0]} :End")
        elif cmd == "MODE" and len(args) == 1 and args[0][0] == "#":
            num(324, f"{args[0]} +nt")
        elif cmd == "MODE" and args[0][0] == "#":
            for user in self.chans[args[0].lower()]:
                self.send(user, f":{mask} MODE {' '.join(args)}")
        elif cmd in ("PRIVMSG", "NOTICE"):
            to = self.chans.get(args[0].lower()) or [u for u in [self.users.get(args[0].lower())] if u]
            out = f":{mask} {cmd} {args[0]} :{args[1]}"
            for user in to:
                if user is not me:
                    self.send(user, out)
            if "echo-message" in me["caps"] or me in to and args[0][0] != "#":
                self.send(me, out)

    def welcome(self, me, num):
        if me.get("user") and me["nick"] != "*" and not me.get("wait") and not me.get("in"):
            me["in"] = True
            num("001", ":Welcome")
            num("005", "CHANTYPES=# PREFIX=(ov)@+ NETWORK=Echo :are supported")
            num(376, ":End of MOTD")

    def close(self):
        self.listen.close()
