// Networking through Soukai, plus an offline room with the same shape for solo play.

export const GAME_ID = 'teak-v1';
const params = new URLSearchParams(location.search);
export const SERVER = params.get('server') || 'https://soukai.ru';

let soukaiPromise = null;

/** Connects once and reuses the connection. */
export function connect(name) {
  if (!soukaiPromise) {
    soukaiPromise = import(`${SERVER}/soukai.js`)
      .then(({ Soukai }) => Soukai.connect({ server: SERVER, game: GAME_ID, name }))
      .then((s) => {
        s.on('disconnected', () => (soukaiPromise = null));
        return s;
      })
      .catch((err) => {
        soukaiPromise = null;
        throw err;
      });
  }
  return soukaiPromise.then((s) => {
    if (name) s.name = name;
    return s;
  });
}

class Emitter {
  #h = new Map();
  on(type, fn) {
    if (!this.#h.has(type)) this.#h.set(type, new Set());
    this.#h.get(type).add(fn);
    return () => this.off(type, fn);
  }
  off(type, fn) {
    this.#h.get(type)?.delete(fn);
  }
  emit(type, ...args) {
    for (const fn of [...(this.#h.get(type) ?? [])]) fn(...args);
  }
}

/** A room with nobody else in it: same API as a Soukai Room. */
export class LocalRoom extends Emitter {
  constructor(name) {
    super();
    this.code = 'СОЛО';
    this.solo = true;
    this.isHost = true;
    this.me = { id: 'me', name, isHost: true };
    this.hostId = 'me';
    this.players = [this.me];
    this.host = this.me;
    this.state = {};
  }
  send() {}
  sendTo() {}
  setState(patch) {
    Object.assign(this.state, patch);
    this.emit('state', this.state, patch);
  }
  lock() {}
  leave() {
    this.emit('close', { reason: 'left' });
  }
}
