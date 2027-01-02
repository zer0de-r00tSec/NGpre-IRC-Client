/* NGpre-IRC-Client - headless frontend for the ZoiteChat core.
 *
 * Replaces the GTK frontend. Every fe_* call of the core becomes one JSON
 * line on a socket that the gateway hands over (NGPRE_CORE_FD); commands from
 * the gateway arrive on the same socket, also as JSON lines.
 *
 * This program is free software; you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation; either version 2 of the License, or
 * (at your option) any later version.
 */

#include "config.h"

#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include <glib.h>
#include <json-glib/json-glib.h>

#include "../common/zoitechat.h"
#include "../common/zoitechatc.h"
#include "../common/cfgfiles.h"
#include "../common/outbound.h"
#define PLUGIN_C
typedef struct session zoitechat_context;
#include "../common/zoitechat-plugin.h"
#include "../common/plugin.h"
#include "../common/server.h"
#include "../common/servlist.h"
#include "../common/userlist.h"
#include "../common/dcc.h"
#include "../common/util.h"
#include "../common/fe.h"

#define MAX_INBUF (4 * 1024 * 1024)

struct session_gui
{
	int id;
	char *network;
	char *name;
	int type;
	char *input;
	int input_pos;
};

typedef enum { ASK_STR, ASK_INT, ASK_BOOL, ASK_CONFIRM } ask_kind;

typedef struct
{
	ask_kind kind;
	void *cb;
	void *cb_no;
	void *ud;
} ask_entry;

extern GSList *plugin_list;		/* plugin.c */

static GMainLoop *main_loop;
static int core_fd = -1;
static int next_sid = 1;
static int next_ask = 1;
static int next_dcc = 1;
static GHashTable *asks;		/* id -> ask_entry */
static GHashTable *dccs;		/* struct DCC* -> id */
static GString *inbuf;
static gboolean rawlog_on = FALSE;

static char *arg_cfgdir = NULL;

/* ---------- JSON output ---------- */

static void
out_send (JsonBuilder *b)
{
	JsonGenerator *gen;
	JsonNode *root;
	char *data;
	gsize len, done = 0;

	json_builder_end_object (b);
	root = json_builder_get_root (b);
	gen = json_generator_new ();
	json_generator_set_root (gen, root);
	data = json_generator_to_data (gen, &len);
	data = g_realloc (data, len + 2);
	data[len++] = '\n';

	while (core_fd >= 0 && done < len)
	{
		gssize n = write (core_fd, data + done, len - done);
		if (n < 0)
		{
			if (errno == EINTR)
				continue;
			core_fd = -1;	/* the gateway is gone; the reader ends us */
			break;
		}
		done += n;
	}

	g_free (data);
	json_node_free (root);
	g_object_unref (gen);
	g_object_unref (b);
}

static JsonBuilder *
ev_new (const char *name)
{
	JsonBuilder *b = json_builder_new ();
	json_builder_begin_object (b);
	json_builder_set_member_name (b, "ev");
	json_builder_add_string_value (b, name);
	return b;
}

static void
put_str (JsonBuilder *b, const char *key, const char *val)
{
	json_builder_set_member_name (b, key);
	if (!val)
		json_builder_add_null_value (b);
	else if (g_utf8_validate (val, -1, NULL))
		json_builder_add_string_value (b, val);
	else
	{
		char *fixed = g_utf8_make_valid (val, -1);
		json_builder_add_string_value (b, fixed);
		g_free (fixed);
	}
}

static void
put_int (JsonBuilder *b, const char *key, gint64 val)
{
	json_builder_set_member_name (b, key);
	json_builder_add_int_value (b, val);
}

static void
put_bool (JsonBuilder *b, const char *key, gboolean val)
{
	json_builder_set_member_name (b, key);
	json_builder_add_boolean_value (b, val ? TRUE : FALSE);
}

static int
sid_of (session *sess)
{
	return sess && sess->gui ? sess->gui->id : 0;
}

static JsonBuilder *
ev_sess (const char *name, session *sess)
{
	JsonBuilder *b = ev_new (name);
	put_int (b, "sid", sid_of (sess));
	return b;
}

static JsonBuilder *
ev_serv (const char *name, server *serv)
{
	JsonBuilder *b = ev_new (name);
	put_int (b, "srv", serv ? serv->id : 0);
	return b;
}

static session *
sess_by_id (int id)
{
	GSList *l;
	for (l = sess_list; l; l = l->next)
	{
		session *s = l->data;
		if (sid_of (s) == id)
			return s;
	}
	return NULL;
}

/* ---------- sessions and servers ---------- */

static void
send_session (session *sess, gboolean fresh)
{
	struct session_gui *g = sess->gui;
	const char *network;
	JsonBuilder *b;

	if (!g)
		return;
	network = server_get_network (sess->server, TRUE);
	if (!network)
		network = "";
	if (!fresh && g->type == sess->type && !g_strcmp0 (g->network, network)
		&& !g_strcmp0 (g->name, sess->channel))
		return;

	g_free (g->network);
	g_free (g->name);
	g->network = g_strdup (network);
	g->name = g_strdup (sess->channel);
	g->type = sess->type;

	b = ev_sess (fresh ? "session.new" : "session.update", sess);
	put_int (b, "srv", sess->server->id);
	put_str (b, "network", network);
	put_str (b, "name", sess->channel);
	put_int (b, "type", sess->type);
	out_send (b);
}

static void
send_server (server *serv)
{
	JsonBuilder *b = ev_serv ("server", serv);
	const char *network = server_get_network (serv, TRUE);

	put_str (b, "network", network ? network : "");
	put_str (b, "host", serv->servername);
	put_str (b, "nick", serv->nick);
	put_bool (b, "connected", serv->connected);
	put_bool (b, "connecting", serv->connecting);
	put_bool (b, "loggedin", serv->end_of_motd);
	put_bool (b, "away", serv->is_away);
	put_bool (b, "tls", serv->use_ssl);
	put_str (b, "nick_prefixes", serv->nick_prefixes);
	put_str (b, "chantypes", serv->chantypes);
	put_str (b, "chanmodes", serv->chanmodes);
	out_send (b);
}

static void
refresh_server (server *serv)
{
	GSList *l;
	send_server (serv);
	for (l = sess_list; l; l = l->next)
	{
		session *s = l->data;
		if (s->server == serv)
			send_session (s, FALSE);
	}
}

void
fe_new_window (struct session *sess, int focus)
{
	sess->gui = g_new0 (struct session_gui, 1);
	sess->gui->id = next_sid++;

	current_sess = sess;
	if (!sess->server->front_session)
		sess->server->front_session = sess;
	if (!sess->server->server_session)
		sess->server->server_session = sess;
	/* current_tab stays NULL: for the "current" tab the core skips the message
	 * and highlight marks, but only the app knows what is on screen */

	send_session (sess, TRUE);
}

void
fe_new_server (struct server *serv)
{
}

void
fe_session_callback (struct session *sess)
{
	if (!sess->gui)
		return;
	out_send (ev_sess ("session.close", sess));
	g_free (sess->gui->network);
	g_free (sess->gui->name);
	g_free (sess->gui->input);
	g_free (sess->gui);
	sess->gui = NULL;
}

void
fe_server_callback (struct server *serv)
{
	out_send (ev_serv ("server.close", serv));
}

void
fe_close_window (struct session *sess)
{
	/* never run out of sessions: the core would quit */
	if (!zoitechat_is_quitting && sess_list && !sess_list->next)
		new_ircwindow (NULL, NULL, SESS_SERVER, 0);
	session_free (sess);
}

void fe_set_channel (struct session *sess) { send_session (sess, FALSE); }

void
fe_set_title (struct session *sess)
{
	JsonBuilder *b;

	send_session (sess, FALSE);
	b = ev_sess ("modes", sess);
	put_str (b, "modes", sess->current_modes);
	out_send (b);
}

void
fe_clear_channel (struct session *sess)
{
	out_send (ev_sess ("parted", sess));
}

void
fe_set_nick (struct server *serv, char *newnick)
{
	JsonBuilder *b = ev_serv ("nick", serv);
	put_str (b, "nick", newnick);
	out_send (b);
}

static gboolean
refresh_later (gpointer data)
{
	if (is_server (data))
		refresh_server (data);
	return FALSE;
}

void
fe_server_event (server *serv, int type, int arg)
{
	refresh_server (serv);
	/* the core reports some changes before it updates its own state */
	g_idle_add (refresh_later, serv);
}

void fe_set_away (server *serv) { send_server (serv); }

void
fe_set_lag (server *serv, long lag)
{
	JsonBuilder *b = ev_serv ("lag", serv);
	/* -1: no answer yet, so it is at least the time since the question */
	put_int (b, "ms", lag == -1 && serv->lag_sent ? make_ping_time () - serv->lag_sent : lag);
	out_send (b);
}

/* ---------- text ---------- */

extern const char *ngpre_event;	/* text.c, name of the text event being shown */

void
fe_print_text (struct session *sess, char *text, time_t stamp,
			   gboolean no_activity)
{
	JsonBuilder *b = ev_sess ("print", sess);
	int level = 1;

	if (no_activity)
		level = 0;
	else if (sess->tab_state & TAB_STATE_NEW_HILIGHT)
		level = 3;
	else if (sess->tab_state & TAB_STATE_NEW_MSG)
		level = 2;
	sess->tab_state = TAB_STATE_NONE;
	sess->last_tab_state = TAB_STATE_NONE;

	put_str (b, "text", text);
	put_int (b, "ts", stamp ? stamp : time (NULL));
	put_int (b, "level", level);
	if (ngpre_event)
		put_str (b, "event", ngpre_event);
	out_send (b);
}

void
fe_set_topic (struct session *sess, char *topic, char *stripped_topic)
{
	JsonBuilder *b = ev_sess ("topic", sess);
	put_str (b, "topic", topic);
	out_send (b);
}

void
fe_set_typing (struct session *sess, const char *nick, const char *state)
{
	JsonBuilder *b = ev_sess ("typing", sess);
	put_str (b, "nick", nick);
	put_str (b, "state", state);
	out_send (b);
}

void
fe_text_clear (struct session *sess, int lines)
{
	JsonBuilder *b = ev_sess ("clear", sess);
	put_int (b, "lines", lines);
	out_send (b);
}

void
fe_add_rawlog (struct server *serv, char *text, int len, int outbound)
{
	JsonBuilder *b;
	char *line;

	if (!rawlog_on)
		return;
	line = g_strndup (text, len);
	b = ev_serv ("rawlog", serv);
	put_str (b, "line", line);
	put_bool (b, "out", outbound);
	out_send (b);
	g_free (line);
}

void
fe_message (char *msg, int flags)
{
	JsonBuilder *b = ev_new ("message");
	put_str (b, "text", msg);
	put_int (b, "flags", flags);
	out_send (b);
}

void fe_beep (session *sess) { out_send (ev_sess ("beep", sess)); }
void fe_flash_window (struct session *sess) { out_send (ev_sess ("flash", sess)); }

void
fe_open_url (const char *url)
{
	JsonBuilder *b = ev_new ("open_url");
	put_str (b, "url", url);
	out_send (b);
}

void
fe_lastlog (session *sess, session *lastlog_sess, char *sstr, gtk_xtext_search_flags flags)
{
	JsonBuilder *b = ev_sess ("search", sess);
	put_str (b, "text", sstr);
	out_send (b);
}

/* ---------- user list ---------- */

static void
send_user (const char *ev, struct session *sess, struct User *u)
{
	JsonBuilder *b = ev_sess (ev, sess);
	char prefix[2] = { u->prefix[0], 0 };

	put_str (b, "nick", u->nick);
	put_str (b, "prefix", prefix);
	put_str (b, "host", u->hostname);
	put_str (b, "account", u->account);
	put_bool (b, "away", u->away);
	put_bool (b, "me", u->me);
	out_send (b);
}

void
fe_userlist_insert (struct session *sess, struct User *u, gboolean sel)
{
	send_user ("user.add", sess, u);
}

int
fe_userlist_remove (struct session *sess, struct User *u)
{
	JsonBuilder *b = ev_sess ("user.del", sess);
	put_str (b, "nick", u->nick);
	out_send (b);
	return 0;
}

void fe_userlist_rehash (struct session *sess, struct User *u) { send_user ("user.update", sess, u); }
void fe_userlist_update (struct session *sess, struct User *u) { send_user ("user.update", sess, u); }
void fe_userlist_clear (struct session *sess) { out_send (ev_sess ("user.clear", sess)); }
void fe_userlist_numbers (struct session *sess) {}
void fe_userlist_set_selected (struct session *sess) {}
void fe_uselect (struct session *sess, char *word[], int do_clear, int scroll_to) {}

/* ---------- lists ---------- */

int fe_is_chanwindow (struct server *serv) { return 1; }

void
fe_open_chan_list (server *serv, char *filter, int do_refresh)
{
	out_send (ev_serv ("chanlist.start", serv));
	serv->p_list_channels (serv, filter ? filter : "", 1);
}

void
fe_add_chan_list (struct server *serv, char *chan, char *users, char *topic)
{
	JsonBuilder *b = ev_serv ("chanlist.item", serv);
	put_str (b, "name", chan);
	put_int (b, "users", users ? atoi (users) : 0);
	put_str (b, "topic", topic);
	out_send (b);
}

void fe_chan_list_end (struct server *serv) { out_send (ev_serv ("chanlist.end", serv)); }

/* returning FALSE lets the core print ban lists as text */
gboolean fe_add_ban_list (struct session *sess, char *mask, char *who, char *when, int rplcode) { return FALSE; }
gboolean fe_ban_list_end (struct session *sess, int rplcode) { return FALSE; }

/* ---------- DCC ---------- */

static void
send_dcc (const char *ev, struct DCC *dcc)
{
	JsonBuilder *b;
	int id = GPOINTER_TO_INT (g_hash_table_lookup (dccs, dcc));

	if (!id)
	{
		id = next_dcc++;
		g_hash_table_insert (dccs, dcc, GINT_TO_POINTER (id));
	}
	b = ev_new (ev);
	put_int (b, "id", id);
	put_int (b, "type", dcc->type);
	put_int (b, "state", dcc->dccstat);
	put_str (b, "nick", dcc->nick);
	put_str (b, "file", dcc->file);
	put_int (b, "size", dcc->size);
	put_int (b, "pos", dcc->pos);
	put_int (b, "cps", dcc->cps);
	out_send (b);
}

void fe_dcc_add (struct DCC *dcc) { send_dcc ("dcc", dcc); }
void fe_dcc_update (struct DCC *dcc) { send_dcc ("dcc", dcc); }

void
fe_dcc_remove (struct DCC *dcc)
{
	send_dcc ("dcc.del", dcc);
	g_hash_table_remove (dccs, dcc);
}

int fe_dcc_open_recv_win (int passive) { return TRUE; }
int fe_dcc_open_send_win (int passive) { return TRUE; }
int fe_dcc_open_chat_win (int passive) { return TRUE; }
void fe_dcc_send_filereq (struct session *sess, char *nick, int maxcps, int passive) {}

/* ---------- questions ---------- */

static void
ask (ask_kind kind, const char *kindname, const char *title, const char *prompt,
	 const char *def, void *cb, void *cb_no, void *ud)
{
	ask_entry *e = g_new0 (ask_entry, 1);
	JsonBuilder *b = ev_new ("ask");
	int id = next_ask++;

	e->kind = kind;
	e->cb = cb;
	e->cb_no = cb_no;
	e->ud = ud;
	g_hash_table_insert (asks, GINT_TO_POINTER (id), e);

	put_int (b, "id", id);
	put_str (b, "kind", kindname);
	put_str (b, "title", title);
	put_str (b, "prompt", prompt);
	put_str (b, "default", def);
	out_send (b);
}

static void
answer (int id, gboolean cancel, const char *value)
{
	ask_entry *e = g_hash_table_lookup (asks, GINT_TO_POINTER (id));
	char *copy;

	if (!e)
		return;
	g_hash_table_steal (asks, GINT_TO_POINTER (id));
	copy = g_strdup (value ? value : "");

	switch (e->kind)
	{
	case ASK_STR:
		((void (*) (int, char *, void *)) e->cb) (cancel, copy, e->ud);
		break;
	case ASK_INT:
		((void (*) (int, int, void *)) e->cb) (cancel, atoi (copy), e->ud);
		break;
	case ASK_BOOL:
		((void (*) (int, void *)) e->cb) (!cancel && atoi (copy), e->ud);
		break;
	case ASK_CONFIRM:
		if (!cancel && atoi (copy))
			((void (*) (void *)) e->cb) (e->ud);
		else if (e->cb_no)
			((void (*) (void *)) e->cb_no) (e->ud);
		break;
	}
	g_free (copy);
	g_free (e);
}

void fe_get_bool (char *title, char *prompt, void *cb, void *ud) { ask (ASK_BOOL, "bool", title, prompt, NULL, cb, NULL, ud); }
void fe_get_str (char *prompt, char *def, void *cb, void *ud) { ask (ASK_STR, "str", NULL, prompt, def, cb, NULL, ud); }
void fe_get_password (char *prompt, void *cb, void *ud) { ask (ASK_STR, "password", NULL, prompt, NULL, cb, NULL, ud); }

void
fe_get_int (char *prompt, int def, void *cb, void *ud)
{
	char buf[32];
	g_snprintf (buf, sizeof (buf), "%d", def);
	ask (ASK_INT, "int", NULL, prompt, buf, cb, NULL, ud);
}

void
fe_confirm (const char *message, void (*yes) (void *), void (*no) (void *), void *ud)
{
	ask (ASK_CONFIRM, "confirm", NULL, message, NULL, yes, no, ud);
}

void
fe_get_file (const char *title, char *initial, void (*callback) (void *userdata, char *file),
			 void *userdata, int flags)
{
	callback (userdata, NULL);		/* there is no file picker on a server */
}

/* ---------- menus and input box (used by scripts) ---------- */

static void
send_menu (const char *ev, menu_entry *me)
{
	JsonBuilder *b = ev_new (ev);
	put_str (b, "path", me->path);
	put_str (b, "label", me->label);
	put_str (b, "cmd", me->cmd);
	put_str (b, "ucmd", me->ucmd);
	put_str (b, "group", me->group);
	put_int (b, "pos", me->pos);
	put_bool (b, "main", me->is_main);
	put_bool (b, "state", me->state);
	put_bool (b, "enable", me->enable);
	out_send (b);
}

void fe_menu_del (menu_entry *me) { send_menu ("menu.del", me); }
void fe_menu_update (menu_entry *me) { send_menu ("menu", me); }
char *fe_menu_add (menu_entry *me) { send_menu ("menu", me); return NULL; }

char *fe_get_inputbox_contents (struct session *sess) { return sess->gui && sess->gui->input ? sess->gui->input : ""; }
int fe_get_inputbox_cursor (struct session *sess) { return sess->gui ? sess->gui->input_pos : 0; }

static void
send_input (struct session *sess)
{
	JsonBuilder *b = ev_sess ("input", sess);
	put_str (b, "text", fe_get_inputbox_contents (sess));
	put_int (b, "pos", sess->gui ? sess->gui->input_pos : 0);
	out_send (b);
}

void
fe_set_inputbox_contents (struct session *sess, char *text)
{
	if (!sess->gui)
		return;
	g_free (sess->gui->input);
	sess->gui->input = g_strdup (text ? text : "");
	sess->gui->input_pos = g_utf8_strlen (sess->gui->input, -1);
	send_input (sess);
}

void
fe_set_inputbox_cursor (struct session *sess, int delta, int pos)
{
	if (!sess->gui)
		return;
	sess->gui->input_pos = MAX (0, delta ? sess->gui->input_pos + pos : pos);
	send_input (sess);
}

/* ---------- main loop glue ---------- */

void fe_timeout_remove (int tag) { g_source_remove (tag); }
int fe_timeout_add (int ms, void *cb, void *ud) { return g_timeout_add (ms, (GSourceFunc) cb, ud); }
int fe_timeout_add_seconds (int s, void *cb, void *ud) { return g_timeout_add_seconds (s, (GSourceFunc) cb, ud); }
void fe_input_remove (int tag) { g_source_remove (tag); }
void fe_idle_add (void *func, void *data) { g_idle_add (func, data); }

int
fe_input_add (int sok, int flags, void *func, void *data)
{
	int tag, type = 0;
	GIOChannel *channel = g_io_channel_unix_new (sok);

	if (flags & FIA_READ)
		type |= G_IO_IN | G_IO_HUP | G_IO_ERR;
	if (flags & FIA_WRITE)
		type |= G_IO_OUT | G_IO_ERR;
	if (flags & FIA_EX)
		type |= G_IO_PRI;
	tag = g_io_add_watch (channel, type, (GIOFunc) func, data);
	g_io_channel_unref (channel);
	return tag;
}

/* ---------- modules ---------- */

void
fe_pluginlist_update (void)
{
	JsonBuilder *b = ev_new ("modules");
	GSList *l;

	json_builder_set_member_name (b, "modules");
	json_builder_begin_array (b);
	for (l = plugin_list; l; l = l->next)
	{
		zoitechat_plugin *pl = l->data;
		if (!pl->version || !pl->version[0])
			continue;
		json_builder_begin_object (b);
		put_str (b, "name", pl->name);
		put_str (b, "version", pl->version);
		put_str (b, "desc", pl->desc);
		put_str (b, "file", pl->filename);
		json_builder_end_object (b);
	}
	json_builder_end_array (b);
	out_send (b);
}

/* ---------- commands from the gateway ---------- */

static const char *
in_str (JsonObject *o, const char *key)
{
	JsonNode *n = json_object_get_member (o, key);
	if (!n || !JSON_NODE_HOLDS_VALUE (n) || json_node_get_value_type (n) != G_TYPE_STRING)
		return NULL;
	return json_node_get_string (n);
}

static gint64
in_int (JsonObject *o, const char *key)
{
	JsonNode *n = json_object_get_member (o, key);
	return n && JSON_NODE_HOLDS_VALUE (n) ? json_node_get_int (n) : 0;
}

static gboolean
in_bool (JsonObject *o, const char *key)
{
	JsonNode *n = json_object_get_member (o, key);
	return n && JSON_NODE_HOLDS_VALUE (n) ? json_node_get_boolean (n) : FALSE;
}

static JsonArray *
in_arr (JsonObject *o, const char *key)
{
	JsonNode *n = json_object_get_member (o, key);
	return n && JSON_NODE_HOLDS_ARRAY (n) ? json_node_get_array (n) : NULL;
}

static void
set_field (char **field, const char *val)
{
	g_free (*field);
	*field = val && *val ? g_strdup (val) : NULL;
}

static void
net_apply (JsonObject *o)
{
	const char *name = in_str (o, "name");
	ircnet *net;
	JsonArray *a;
	guint i;

	if (!name || !*name)
		return;
	net = servlist_net_find ((char *) name, NULL, strcmp);
	if (!net)
		net = servlist_net_add ((char *) name, "", FALSE);

	/* nick fields are copied into fixed buffers by the core */
	set_field (&net->nick, in_str (o, "nick"));
	if (net->nick && strlen (net->nick) >= NICKLEN)
		net->nick[NICKLEN - 1] = 0;
	set_field (&net->nick2, in_str (o, "nick2"));
	set_field (&net->user, in_str (o, "user"));
	set_field (&net->real, in_str (o, "realname"));
	set_field (&net->pass, in_str (o, "password"));
	set_field (&net->encoding, in_str (o, "encoding"));
	if (!net->encoding)
		net->encoding = g_strdup (IRC_DEFAULT_CHARSET);
	net->logintype = in_int (o, "login");
	net->selected = 0;
	net->flags = FLAG_USE_SSL | FLAG_CYCLE;
	if (!net->nick)
		net->flags |= FLAG_USE_GLOBAL;
	if (in_bool (o, "allow_invalid_cert"))
		net->flags |= FLAG_ALLOW_INVALID;
	if (in_bool (o, "proxy"))
		net->flags |= FLAG_USE_PROXY;

	while (net->servlist)
		servlist_server_remove (net, net->servlist->data);
	while (net->commandlist)
		servlist_command_remove (net, net->commandlist->data);
	while (net->favchanlist)
		servlist_favchan_remove (net, net->favchanlist->data);

	if ((a = in_arr (o, "servers")))
		for (i = 0; i < json_array_get_length (a); i++)
			servlist_server_add (net, (char *) json_array_get_string_element (a, i));
	if ((a = in_arr (o, "commands")))
		for (i = 0; i < json_array_get_length (a); i++)
			servlist_command_add (net, (char *) json_array_get_string_element (a, i));
	if ((a = in_arr (o, "channels")))
		for (i = 0; i < json_array_get_length (a); i++)
			servlist_favchan_add (net, (char *) json_array_get_string_element (a, i));
}

static void
networks_set (JsonObject *o)
{
	JsonArray *a = in_arr (o, "networks");
	GSList *l, *next;
	guint i;

	if (!a)
		return;
	for (l = network_list; l; l = next)
	{
		ircnet *net = l->data;
		gboolean keep = FALSE;

		next = l->next;
		for (i = 0; i < json_array_get_length (a); i++)
			if (!g_strcmp0 (in_str (json_array_get_object_element (a, i), "name"), net->name))
				keep = TRUE;
		if (!keep)
			servlist_net_remove (net);
	}
	for (i = 0; i < json_array_get_length (a); i++)
		net_apply (json_array_get_object_element (a, i));
}

static void
net_connect (const char *name)
{
	ircnet *net = name ? servlist_net_find ((char *) name, NULL, strcmp) : NULL;
	session *use = NULL;
	GSList *l;

	if (!net)
		return;
	/* already there? reconnect that one; otherwise take an idle blank tab */
	for (l = serv_list; l; l = l->next)
	{
		server *serv = l->data;
		if (serv->network == net)
		{
			if (serv->connected || serv->connecting)
				return;
			use = serv->server_session;
			break;
		}
		if (!use && !serv->network && !serv->connected && !serv->connecting && !serv->servername[0])
			use = serv->server_session;
	}
	servlist_connect (use, net, TRUE);
}

static void
handle_line (const char *line, gsize len)
{
	JsonParser *parser = json_parser_new ();
	JsonNode *root;
	JsonObject *o;
	const char *op;
	session *sess;

	if (!json_parser_load_from_data (parser, line, len, NULL)
		|| !(root = json_parser_get_root (parser)) || !JSON_NODE_HOLDS_OBJECT (root))
	{
		g_object_unref (parser);
		return;
	}
	o = json_node_get_object (root);
	op = in_str (o, "op");
	sess = sess_by_id (in_int (o, "sid"));

	if (!op)
		;
	else if (!strcmp (op, "input"))
	{
		const char *text = in_str (o, "text");
		if (!sess)
			sess = is_session (current_sess) ? current_sess : (sess_list ? sess_list->data : NULL);
		if (sess && text)
		{
			char *copy = g_strdup (text);
			current_sess = sess;
			sess->server->front_session = sess;
			handle_multiline (sess, copy, FALSE, in_bool (o, "plain"));
			g_free (copy);
		}
	}
	else if (!strcmp (op, "focus") && sess)
	{
		current_sess = sess;
		sess->server->front_session = sess;
		plugin_emit_dummy_print (sess, "Focus Tab");
	}
	else if (!strcmp (op, "close") && sess)
		fe_close_window (sess);
	else if (!strcmp (op, "networks.set"))
		networks_set (o);
	else if (!strcmp (op, "connect"))
		net_connect (in_str (o, "network"));
	else if (!strcmp (op, "answer"))
		answer (in_int (o, "id"), in_bool (o, "cancel"), in_str (o, "value"));
	else if (!strcmp (op, "rawlog"))
		rawlog_on = in_bool (o, "on");
	else if (!strcmp (op, "dcc.accept") || !strcmp (op, "dcc.abort"))
	{
		GHashTableIter it;
		gpointer key, val;
		struct DCC *found = NULL;

		g_hash_table_iter_init (&it, dccs);
		while (g_hash_table_iter_next (&it, &key, &val))
			if (GPOINTER_TO_INT (val) == in_int (o, "id"))
				found = key;
		if (found && !strcmp (op, "dcc.accept"))
			dcc_get (found);
		else if (found)
			dcc_abort (current_sess, found);
	}
	else if (!strcmp (op, "quit"))
		zoitechat_exit ();

	g_object_unref (parser);
}

static gboolean
handle_input (GIOChannel *ch, GIOCondition cond, gpointer data)
{
	char buf[65536];
	gssize n;
	char *nl;

	do
		n = read (g_io_channel_unix_get_fd (ch), buf, sizeof (buf));
	while (n < 0 && errno == EINTR);

	if (n <= 0 || inbuf->len + n > MAX_INBUF)
	{
		core_fd = -1;
		zoitechat_exit ();
		return FALSE;
	}
	g_string_append_len (inbuf, buf, n);
	while ((nl = memchr (inbuf->str, '\n', inbuf->len)))
	{
		gsize len = nl - inbuf->str;
		char *line = g_strndup (inbuf->str, len);
		g_string_erase (inbuf, 0, len + 1);
		handle_line (line, len);
		g_free (line);
	}
	return TRUE;
}

/* ---------- start and stop ---------- */

static const GOptionEntry gopt_entries[] =
{
	{"cfgdir", 'd', 0, G_OPTION_ARG_STRING, &arg_cfgdir, "Config directory", "PATH"},
	{NULL}
};

int
fe_args (int argc, char *argv[])
{
	GError *error = NULL;
	GOptionContext *context;
	const char *fd = g_getenv ("NGPRE_CORE_FD");

	setlocale (LC_ALL, "");
	bindtextdomain (GETTEXT_PACKAGE, LOCALEDIR);
	bind_textdomain_codeset (GETTEXT_PACKAGE, "UTF-8");
	textdomain (GETTEXT_PACKAGE);

	context = g_option_context_new (NULL);
	g_option_context_add_main_entries (context, gopt_entries, NULL);
	if (!g_option_context_parse (context, &argc, &argv, &error))
	{
		fprintf (stderr, "%s\n", error->message);
		return 1;
	}
	g_option_context_free (context);

	if (!fd)
	{
		fprintf (stderr, "ngpre-core is started by the gateway (NGPRE_CORE_FD is not set)\n");
		return 1;
	}
	core_fd = atoi (fd);
	g_unsetenv ("NGPRE_CORE_FD");
	arg_dont_autoconnect = TRUE;	/* the gateway connects, after networks.set */
	return -1;
}

void
fe_init (void)
{
	JsonBuilder *b;

	asks = g_hash_table_new_full (NULL, NULL, NULL, g_free);
	dccs = g_hash_table_new (NULL, NULL);
	inbuf = g_string_new (NULL);

	/* settings this frontend depends on, whatever the config file says */
	prefs.hex_gui_tab_server = 1;
	prefs.hex_gui_slist_skip = 1;
	prefs.hex_text_replay = 0;		/* the gateway keeps the (encrypted) history */
	prefs.hex_irc_logging = 0;		/* no plain text logs on disk */
	prefs.hex_gui_lagometer = 1;

	b = ev_new ("hello");
	put_str (b, "version", PACKAGE_VERSION);
	out_send (b);
}

void
fe_main (void)
{
	GIOChannel *ch = g_io_channel_unix_new (core_fd);

	main_loop = g_main_loop_new (NULL, FALSE);
	g_io_add_watch (ch, G_IO_IN | G_IO_HUP | G_IO_ERR, handle_input, NULL);
	out_send (ev_new ("ready"));
	g_main_loop_run (main_loop);
}

void
fe_exit (void)
{
	if (main_loop)
		g_main_loop_quit (main_loop);
}

fe_preferences_save_result
fe_preferences_persistence_save_all (void)
{
	fe_preferences_save_result result = { 0 };

	result.success = save_config () != 0;
	result.config_failed = !result.success;
	return result;
}

/* ---------- not needed without a window ---------- */

void fe_cleanup (void) {}
void fe_set_tab_color (struct session *sess, tabcolor col) {}
void fe_update_mode_buttons (struct session *sess, char mode, char sign) {}
void fe_update_channel_key (struct session *sess) {}
void fe_update_channel_limit (struct session *sess) {}
void fe_notify_update (char *name) {}
void fe_notify_ask (char *name, char *networks) {}
void fe_progressbar_start (struct session *sess) {}
void fe_progressbar_end (struct server *serv) {}
void fe_url_add (const char *text) {}
void fe_buttons_update (struct session *sess) {}
void fe_dlgbuttons_update (struct session *sess) {}
void fe_set_nonchannel (struct session *sess, int state) {}
void fe_ignore_update (int level) {}
void fe_set_throttle (server *serv) {}
void fe_serverlist_open (session *sess) { out_send (ev_new ("open_networks")); }
int fe_gui_info (session *sess, int info_type) { return 0; }
void *fe_gui_info_ptr (session *sess, int info_type) { return NULL; }
void fe_tray_set_flash (const char *f1, const char *f2, int timeout) {}
void fe_tray_set_file (const char *filename) {}
void fe_tray_set_icon (feicon icon) {}
void fe_tray_set_tooltip (const char *text) {}
const char *fe_get_default_font (void) { return NULL; }

void
fe_ctrl_gui (session *sess, fe_gui_action action, int arg)
{
	if (action == FE_GUI_FOCUS)
	{
		current_sess = sess;
		sess->server->front_session = sess;
		out_send (ev_sess ("focus", sess));
	}
}
