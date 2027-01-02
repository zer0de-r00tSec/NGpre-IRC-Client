"""Groups the core's text events, so that the app can colour each group on its own."""
from __future__ import annotations

KINDS = {
    "say": ("Channel Message", "Private Message", "Private Message to Dialog"),
    "own": ("Your Message", "Message Send"),
    "hit": ("Channel Msg Hilight", "Channel Action Hilight"),
    "action": ("Channel Action", "Private Action", "Private Action to Dialog", "Your Action"),
    "notice": ("Notice", "Notice Send"),
    "announce": ("Channel Notice", "Receive Wallops"),
    "join": ("Join", "You Join"),
    "part": ("Part", "Part with Reason", "You Part", "You Part with Reason"),
    "quit": ("Quit",),
    "rename": ("Change Nick", "Your Nick Changing"),
    "kick": ("Kick", "You Kicked", "Killed"),
    "topic": ("Topic", "Topic Change", "Topic Creation"),
    "motd": ("Motd", "MOTD Skipped"),
    "mode": ("Raw Modes", "Channel Ban", "Channel DeHalfOp", "Channel DeOp", "Channel DeVoice", "Channel Exempt",
             "Channel Half-Operator", "Channel INVITE", "Channel Mode Generic", "Channel Modes", "Channel Operator",
             "Channel Quiet", "Channel Remove Exempt", "Channel Remove Invite", "Channel Remove Keyword",
             "Channel Remove Limit", "Channel Set Key", "Channel Set Limit", "Channel UnBan", "Channel UnQuiet",
             "Channel Voice"),
    "error": ("Banned", "Connection Failed", "Disconnected", "Fail", "Fail Command", "Invite", "Keyword", "Nick Clash",
              "Nick Erroneous", "Nick Failed", "Ping Timeout", "Server Error", "Unknown Host", "User Limit",
              "DCC CHAT Failed", "DCC Conection Failed", "DCC Malformed", "DCC RECV Failed",
              "DCC RECV File Open Error", "DCC SEND Failed", "DCC Stall", "DCC Timeout"),
    "info": ("Ban List", "Channel Creation", "Channel List", "Channel Url", "Invited", "Invited Other", "Ping Reply",
             "Users On Channel", "Your Invitation", "Found IP", "Resolving User"),
}
BY_EVENT = {event: kind for kind, events in KINDS.items() for event in events}


def kind_of(event: str | None) -> str:
    """Empty for text without an event, such as the output of scripts and help."""
    if not event:
        return ""
    if event.startswith(("WhoIs", "DCC", "CTCP", "Notify", "Ignore")) and event not in BY_EVENT:
        return "info"
    return BY_EVENT.get(event, "server")
