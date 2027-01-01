// Verbindung zum Docker: TLS 1.3, ein JSON-Objekt pro Zeile (docs/PROTOKOLL.md).
import { EventEmitter } from 'node:events';
import tls from 'node:tls';

const MAX_LINE = 64 * 1024 * 1024;

export class CertificateError extends Error {
  constructor(fingerprint, known) {
    super(known ? 'Das Zertifikat hat sich geändert.' : 'Unbekanntes Zertifikat.');
    this.fingerprint = fingerprint;
    this.changed = Boolean(known);
  }
}

export class AuthError extends Error {}

/**
 * Ereignisse: 'event' (Objekt vom Docker), 'close' (nach erfolgreicher Anmeldung getrennt).
 */
export class Link extends EventEmitter {
  #socket = null;
  #parts = [];
  #size = 0;
  #pending = new Map();
  #next = 1;
  #ready = false;

  /** Prüft erst das Zertifikat und schickt danach die Anmeldung. */
  connect({ host, port, pin, auth, timeout = 15000 }) {
    return new Promise((resolve, reject) => {
      const socket = tls.connect({
        host, port, minVersion: 'TLSv1.3', rejectUnauthorized: false,
        servername: /^[\d.]+$|:/.test(host) ? undefined : host,
      });
      this.#socket = socket;
      socket.setNoDelay(true);
      socket.setKeepAlive(true, 30000);
      const timer = setTimeout(() => fail(new Error('Der Docker antwortet nicht.')), timeout);
      const fail = (error) => {
        clearTimeout(timer);
        reject(error);
        socket.destroy();
      };
      socket.once('error', (e) => fail(new Error(explain(e))));
      socket.once('secureConnect', () => {
        const fingerprint = socket.getPeerCertificate().fingerprint256;
        // Entweder ein öffentlich gültiges Zertifikat oder genau das, dem der Nutzer vertraut hat.
        if (fingerprint !== pin && !socket.authorized) {
          fail(new CertificateError(fingerprint, pin));
          return;
        }
        this.#write({ op: 'auth', ...auth });
      });
      socket.on('data', (chunk) => this.#read(chunk, (msg) => {
        if (this.#ready) return this.#dispatch(msg);
        if (msg.ev === 'auth.ok') {
          clearTimeout(timer);
          this.#ready = true;
          resolve({ token: msg.token, expires: msg.expires, protocol: msg.protocol });
        } else if (msg.ev === 'auth.failed') {
          fail(new AuthError(msg.text));
        }
        return undefined;
      }));
      socket.on('close', () => {
        fail(new Error('Der Docker hat die Verbindung beendet.'));
        for (const { no } of this.#pending.values()) no(new Error('Verbindung getrennt.'));
        this.#pending.clear();
        if (this.#ready) this.emit('close');
        this.#ready = false;
      });
    });
  }

  #write(msg) {
    this.#socket.write(`${JSON.stringify(msg)}\n`);
  }

  #read(chunk, each) {
    let rest = chunk;
    let at;
    while ((at = rest.indexOf(10)) !== -1) {
      const line = Buffer.concat([...this.#parts, rest.subarray(0, at)]);
      this.#parts = [];
      this.#size = 0;
      rest = rest.subarray(at + 1);
      let msg;
      try { msg = JSON.parse(line.toString('utf8')); } catch { continue; }
      each(msg);
    }
    if (rest.length) {
      this.#parts.push(rest);
      this.#size += rest.length;
      if (this.#size > MAX_LINE) this.#socket.destroy();
    }
  }

  #dispatch(msg) {
    if (msg.ev !== 'reply') { this.emit('event', msg); return; }
    const waiting = this.#pending.get(msg.re);
    if (!waiting) return;
    this.#pending.delete(msg.re);
    if (msg.ok) waiting.yes(msg);
    else waiting.no(new Error(msg.text));
  }

  request(op, args = {}) {
    if (!this.#ready) return Promise.reject(new Error('Nicht verbunden.'));
    const id = this.#next++;
    return new Promise((yes, no) => {
      this.#pending.set(id, { yes, no });
      this.#write({ ...args, op, id });
    });
  }

  close() {
    this.#socket?.destroy();
  }
}

function explain(error) {
  switch (error.code) {
    case 'ECONNREFUSED': return 'Unter dieser Adresse läuft kein Docker-Kern.';
    case 'ENOTFOUND': case 'EAI_AGAIN': return 'Diese Adresse gibt es nicht.';
    case 'EHOSTUNREACH': case 'ENETUNREACH': case 'ETIMEDOUT': return 'Der Docker ist nicht erreichbar.';
    default: return `Verbindung fehlgeschlagen (${error.code || error.message}).`;
  }
}
