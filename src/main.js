// TEAK: a short co-op climb. Glue between screens, the network and the game loop.
import { W, TOP, CAMPS, ZONES, METERS, zoneAt, makeWorld } from './world.js';
import { Climber, CODE } from './climber.js';
import { Renderer, colorFor, formatTime } from './render.js';
import { Input } from './input.js';
import { connect, LocalRoom, SERVER } from './net.js';
import { initTelegram, browserFullscreen, tgName, startRoom, haptic, confirmBox, setBack, guardClose, shareRoom } from './telegram.js';

const GRACE = 10; // seconds before the fog starts to rise
const SEND_EVERY = 1 / 12;
const $ = (s) => document.querySelector(s);

const renderer = new Renderer($('#c'));
initTelegram({ onInsets: () => renderer.resize() });
const input = new Input({ stick: $('#stick'), knob: $('#knob'), jumpBtn: $('#jumpBtn'), pitonBtn: $('#pitonBtn'), zone: $('#touch') });

let world = makeWorld(20261217); // backdrop for the menu
let room = null;
let me = null; // local Climber while a run is on
let running = false;
const remotes = new Map();
let rocks = [];
let fogAt = 0; // when the last fog value arrived
let sendAcc = 0;
let hostTimer = null;
let hostLast = 0;
let rockTimer = 3;
let soukai = null;
let autoStart = false;

// ---------- tiny sound effects ----------
let ac = null;
function sfx(freq, dur = 0.08, type = 'square', vol = 0.04, slide = 1) {
  try {
    ac ??= new AudioContext();
    if (ac.state === 'suspended') ac.resume();
    const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide !== 1) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ac.destination);
    o.start(t);
    o.stop(t + dur);
  } catch {}
}
const buzz = haptic;

// ---------- screens ----------
function show(id) {
  for (const s of ['#menu', '#lobby', '#result']) $(s).hidden = s !== id;
  const playing = id === null;
  $('#controls').hidden = !playing;
  $('#quit').hidden = !playing;
  $('#touch').classList.toggle('on', playing);
  input.enabled = playing;
  if (!playing) input.reset();
  // Telegram: its Back button leaves the climb / room, and closing mid-climb asks first.
  guardClose(playing);
  setBack(playing ? askQuit : id === '#menu' ? null : () => room?.leave());
}
async function askQuit() {
  if (await confirmBox('Покинуть восхождение?')) room?.leave();
}
const status = (t) => ($('#status').textContent = t);

const nameInput = $('#name');
nameInput.value = localStorage.getItem('teak-name') || tgName();
const params = new URLSearchParams(location.search);
// Invited by link: ?room=CODE on the web, t.me/bot/app?startapp=CODE in Telegram.
const invited = startRoom() || (params.get('room') ?? '').toUpperCase();
if (invited) {
  $('#code').value = invited;
  status('Вас позвали в комнату — нажмите «Войти».');
  $('#join').classList.add('primary');
}
const myName = () => {
  const n = nameInput.value.trim().slice(0, 16) || `Скалолаз ${Math.floor(Math.random() * 900 + 100)}`;
  localStorage.setItem('teak-name', n);
  nameInput.value = n;
  return n;
};

const menuButtons = () => [...document.querySelectorAll('#menu button:not(#cancel)')];
async function online(action, waitText) {
  const name = myName();
  menuButtons().forEach((b) => (b.disabled = true));
  status('Подключаемся к серверу…');
  try {
    const s = await connect(name);
    if (s !== soukai) {
      soukai = s;
      s.on('queue', ({ waiting, players }) => status(`Ищем напарников… ${waiting}${players ? ` из ${players}` : ''}`));
      s.on('disconnected', () => (soukai = null));
    }
    status(waitText);
    enterRoom(await action(soukai));
  } catch (err) {
    console.error(err);
    const msg = {
      CANCELLED: 'Поиск отменён.',
      ROOM_NOT_FOUND: 'Комната с таким кодом не найдена.',
      ROOM_FULL: 'В комнате нет мест.',
      ROOM_LOCKED: 'Там уже идёт восхождение.',
      SERVER_UNREACHABLE: 'Сервер недоступен. Можно сыграть одному.',
    }[err.code];
    status(msg ?? `Не получилось: ${err.message}`);
  } finally {
    menuButtons().forEach((b) => (b.disabled = false));
    $('#cancel').hidden = true;
  }
}

$('#solo').onclick = () => {
  sfx(660, 0.08);
  enterRoom(new LocalRoom(myName()));
  startRun();
};
document.querySelectorAll('[data-quick]').forEach((b) =>
  b.addEventListener('click', () => {
    $('#cancel').hidden = false;
    autoStart = true;
    online((s) => s.quickMatch({ players: Number(b.dataset.quick) }), 'Ищем напарников…');
  }),
);
$('#cancel').onclick = () => soukai?.cancelQuickMatch();
$('#create').onclick = () => {
  autoStart = false;
  online((s) => s.createRoom({ maxPlayers: 4, public: false }), 'Создаём комнату…');
};
$('#join').onclick = () => {
  const code = $('#code').value.trim();
  if (!code) return status('Введите код комнаты.');
  autoStart = false;
  online((s) => s.joinRoom(code), 'Заходим…');
};

$('#start').onclick = () => room?.isHost && startRun();
$('#again').onclick = () => room?.isHost && startRun();
$('#leave').onclick = () => room?.leave();
$('#resLeave').onclick = () => room?.leave();
$('#quit').onclick = askQuit;
$('#share').onclick = async () => {
  const url = `${location.origin}${location.pathname}?room=${room.code}${params.get('server') ? `&server=${encodeURIComponent(SERVER)}` : ''}`;
  const note = await shareRoom(room.code, url);
  if (note) $('#share').textContent = note;
};
// Plain mobile browser: fullscreen on the first menu tap (Telegram does it itself at start).
$('#menu').addEventListener('click', (e) => e.target.closest('button') && browserFullscreen());

// ---------- room ----------
function enterRoom(r) {
  room = r;
  remotes.clear();
  const hostTypes = ['piton', 'camp', 'summit', 'ghost', 'alive'];
  for (const t of hostTypes) r.on(t, (data, from) => r.isHost && hostHandle(t, data, from));

  r.on('state', onState);
  r.on('join', (p) => {
    renderLobby();
    if (running) renderer.toast(`${p.name} рядом`);
  });
  r.on('leave', (p) => {
    remotes.delete(p.id);
    renderLobby();
    renderer.toast(`${p.name} покидает гору`, '#ccc');
  });
  r.on('ready', () => {
    renderLobby();
    if (autoStart && r.isHost) setTimeout(() => room === r && r.state.phase !== 'play' && startRun(), 1200);
  });
  r.on('host-lost', () => renderer.toast('Связь с ведущим потеряна…', '#ffb3b3'));
  r.on('host-change', (h) => {
    if (r.isHost && r.state.phase === 'play') startHostLoop();
    renderer.toast(h.id === r.me.id ? 'Теперь ты ведущий' : `Ведущий: ${h.name}`, '#cde');
    renderLobby();
  });
  r.on('p', (d, from) => {
    let o = remotes.get(from.id);
    if (!o) {
      o = { id: from.id, name: from.name, x: d.x, y: d.y, tx: d.x, ty: d.y, anim: 0 };
      remotes.set(from.id, o);
    }
    o.moving = Math.hypot(d.x - o.tx, d.y - o.ty) > 0.8;
    Object.assign(o, { tx: d.x, ty: d.y, m: d.m, face: d.f, s: d.s, seen: performance.now() });
    if (Math.hypot(o.x - d.x, o.y - d.y) > 200) Object.assign(o, { x: d.x, y: d.y });
  });
  r.on('catch', (d, from) => {
    if (!me?.alive) return;
    me.st = Math.max(0, me.st - 15);
    renderer.toast(`${from.name} хватается за тебя!`, '#ffd84c');
    buzz('medium');
  });
  r.on('rock', (d) => running && rocks.push({ x: d.x, y: TOP + 40, vy: -430 }));
  r.on('close', ({ reason }) => {
    if (room !== r) return;
    stopHostLoop();
    running = false;
    me = null;
    room = null;
    world = makeWorld(20261217);
    show('#menu');
    const why = { left: '', kicked: 'Вас исключили из комнаты.', 'host-left': 'Ведущий ушёл.', 'host-lost': 'Связь с ведущим пропала.' }[reason];
    status(why ?? `Комната закрыта: ${reason}`);
  });

  if (r.state.phase === 'play' && r.state.seed) beginRun(r.state);
  else if (r.state.phase === 'end') showResults(r.state);
  else {
    show('#lobby');
    renderLobby();
  }
}

function renderLobby() {
  if (!room) return;
  $('#roomCode').textContent = room.code;
  $('#share').hidden = !!room.solo;
  $('#share').textContent = 'Позвать друзей';
  $('#players').replaceChildren(
    ...room.players.map((p) => {
      const li = document.createElement('li');
      const dot = document.createElement('i');
      dot.style.background = colorFor(p.id);
      li.append(dot, `${p.name}${p.id === room.me.id ? ' (ты)' : ''}${p.isHost || p.id === room.hostId ? ' · ведущий' : ''}`);
      return li;
    }),
  );
  $('#start').hidden = !room.isHost;
  $('#again').hidden = !room.isHost;
  $('#lobbyHint').textContent = room.isHost
    ? room.players.length < 2
      ? 'Можно идти одному или дождаться друзей (до 4).'
      : `В связке ${room.players.length}. Готовы?`
    : 'Ждём, когда ведущий начнёт восхождение…';
  $('#resHint').textContent = room.isHost ? '' : 'Ведущий может начать заново.';
}

// ---------- host side ----------
function startRun() {
  if (!room?.isHost) return;
  room.lock?.(true);
  rocks = [];
  room.setState({
    phase: 'play',
    seed: Math.floor(Math.random() * 2 ** 31),
    t: 0,
    fog: -160,
    pitons: [],
    pitonsLeft: room.players.length > 2 ? 4 : 3,
    camp: 0,
    ghosts: {},
    summit: {},
  });
}

function startHostLoop() {
  stopHostLoop();
  hostLast = performance.now();
  hostTimer = setInterval(hostTick, 200);
}
function stopHostLoop() {
  clearInterval(hostTimer);
  hostTimer = null;
}

function hostTick() {
  if (!room?.isHost) return stopHostLoop();
  const st = room.state;
  if (st.phase !== 'play') return stopHostLoop();
  const now = performance.now();
  const dt = Math.min(1, (now - hostLast) / 1000);
  hostLast = now;
  const t = st.t + dt;
  let fog = st.fog;
  if (t > GRACE) fog = Math.min(TOP - 70, fog + ZONES[zoneAt(Math.max(0, fog))].fog * dt);
  const patch = { t, fog };
  const out = room.players.filter((p) => !st.summit[p.id] && !st.ghosts[p.id]);
  if (out.length === 0) patch.phase = 'end';
  room.setState(patch);

  // Falling rocks on the peak, while anybody is up there.
  const ys = [me?.alive ? me.y : -1, ...[...remotes.values()].filter((o) => o.m !== 'g' && o.m !== 't').map((o) => o.y)];
  const targets = ys.filter((y) => y > CAMPS[1] - 100);
  if (patch.phase !== 'end' && targets.length) {
    rockTimer -= dt;
    if (rockTimer <= 0) {
      rockTimer = 1.4 + Math.random() * 1.6;
      const all = [me, ...remotes.values()].filter((o) => o && o.y > CAMPS[1] - 100);
      const aim = all[Math.floor(Math.random() * all.length)];
      const x = Math.max(12, Math.min(W - 12, Math.random() < 0.6 && aim ? aim.x + (Math.random() - 0.5) * 50 : Math.random() * W));
      room.send('rock', { x: Math.round(x) });
      rocks.push({ x, y: TOP + 40, vy: -430 });
    }
  }
}

function hostHandle(type, d, from) {
  const st = room.state;
  if (st.phase !== 'play') return;
  switch (type) {
    case 'piton':
      if (st.pitonsLeft > 0 && Number.isFinite(d?.x) && Number.isFinite(d?.y))
        room.setState({ pitons: [...st.pitons, { x: d.x, y: d.y, by: from.name }], pitonsLeft: st.pitonsLeft - 1 });
      break;
    case 'camp':
      if (d?.i > st.camp) room.setState({ camp: d.i, campBy: from.name, pitonsLeft: st.pitonsLeft + 1, ghosts: {} });
      break;
    case 'summit':
      if (!st.summit[from.id]) room.setState({ summit: { ...st.summit, [from.id]: { name: from.name, t: Math.round(st.t * 10) / 10 } } });
      break;
    case 'ghost':
      room.setState({ ghosts: { ...st.ghosts, [from.id]: from.name } });
      break;
    case 'alive': {
      const ghosts = { ...st.ghosts };
      delete ghosts[from.id];
      room.setState({ ghosts });
      break;
    }
  }
}

/** Ask the host. If we are the host, just do it. */
function toHost(type, data = {}) {
  if (!room) return;
  if (room.isHost) hostHandle(type, data, room.me);
  else room.sendTo(room.hostId, type, data);
}

// ---------- everyone ----------
function onState(state, patch) {
  if ('fog' in patch) fogAt = performance.now();
  if (patch.phase === 'play' && 'seed' in patch) return beginRun(state);
  if (patch.phase === 'end') return showResults(state);
  if (!running) return;
  if ('pitonsLeft' in patch) $('#pitonCount').textContent = state.pitonsLeft;
  if ('pitons' in patch && patch.pitons.length) {
    const last = patch.pitons[patch.pitons.length - 1];
    if (last.by !== room.me.name) renderer.toast(`${last.by} забивает крюк`, '#f2c43d');
  }
  if ('camp' in patch && state.camp > 0) {
    if (me && me.mode === 'ghost') {
      me.revive(CAMPS[state.camp - 1]);
      toHost('alive');
      renderer.toast('Ты снова в игре! Отдышись у костра', '#9be15d');
      sfx(520, 0.3, 'triangle', 0.06, 2);
    } else if (state.campBy !== room.me.name) {
      renderer.toast(`${state.campBy} у лагеря ${state.camp}: +1 крюк`, '#ffa21f');
    }
  }
}

function beginRun(state) {
  world = makeWorld(state.seed);
  const order = room.players.map((p) => p.id).sort();
  const i = Math.max(0, order.indexOf(room.me.id));
  me = new Climber(world, W / 2 + (i - (order.length - 1) / 2) * 34);
  remotes.clear();
  rocks = [];
  running = true;
  fogAt = performance.now();
  renderer.camY = 0;
  renderer.toasts = [];
  $('#pitonCount').textContent = state.pitonsLeft;
  show(null);
  renderer.toast('Вперёд, к вершине!');
  renderer.toast(`Мгла поднимется через ${GRACE} с`, '#d9c8ff');
  sfx(440, 0.15, 'triangle', 0.06, 1.5);
  if (room.isHost) startHostLoop();
}

function showResults(state) {
  running = false;
  stopHostLoop();
  const ids = new Set([...room.players.map((p) => p.id), ...Object.keys(state.summit ?? {}), ...Object.keys(state.ghosts ?? {})]);
  const nameOf = (id) => room.players.find((p) => p.id === id)?.name ?? state.summit?.[id]?.name ?? state.ghosts?.[id] ?? '—';
  const rows = [...ids].map((id) => ({ id, name: nameOf(id), top: state.summit?.[id] }));
  rows.sort((a, b) => (a.top ? a.top.t : 1e9) - (b.top ? b.top.t : 1e9));
  const made = rows.filter((r) => r.top).length;
  $('#resTitle').textContent = made === rows.length ? 'Вершина покорена!' : made ? `На вершине ${made} из ${rows.length}` : 'Гора победила';
  $('#resSub').textContent =
    made === rows.length ? `Вся связка наверху за ${formatTime(state.t)}` : made ? 'Почти! В следующий раз — всей связкой.' : 'Мгла оказалась быстрее. Ещё попытка?';
  $('#resList').replaceChildren(
    ...rows.map((r) => {
      const li = document.createElement('li');
      const dot = document.createElement('i');
      dot.style.background = colorFor(r.id);
      li.append(dot, `${r.top ? '🏔' : '👻'} ${r.name}${r.id === room.me.id ? ' (ты)' : ''}`);
      const tm = document.createElement('span');
      tm.textContent = r.top ? formatTime(r.top.t) : 'во мгле';
      li.append(tm);
      return li;
    }),
  );
  renderLobby();
  show('#result');
  sfx(made ? 660 : 220, 0.4, 'triangle', 0.06, made ? 1.5 : 0.6);
}

function currentFog() {
  const st = room?.state;
  if (!st || st.fog == null) return -1000;
  if (room.isHost || st.t < GRACE) return st.fog;
  const ahead = Math.min(0.5, (performance.now() - fogAt) / 1000);
  return Math.min(TOP - 70, st.fog + ZONES[zoneAt(Math.max(0, st.fog))].fog * ahead);
}
function gameTime() {
  const st = room?.state;
  if (!st) return 0;
  return (st.t ?? 0) + (room.isHost ? 0 : Math.min(0.5, (performance.now() - fogAt) / 1000));
}
/** Gusts on the peak: a few seconds of wind every 9 seconds, alternating sides. */
function windAt(t, y) {
  if (y < CAMPS[1] - 40) return 0;
  const k = t % 9, cycle = Math.floor(t / 9);
  if (k < 6.2) return 0;
  return (cycle % 2 ? 1 : -1) * Math.sin(((k - 6.2) / 2.8) * Math.PI);
}

function placePiton() {
  const st = room.state;
  if (!me.alive || me.mode === 'summit' || me.mode === 'fall') return;
  if (!(st.pitonsLeft > 0)) {
    renderer.toast('Крюков не осталось', '#ccc');
    return;
  }
  if (st.pitons.some((p) => Math.hypot(p.x - me.x, p.y - me.y) < 60)) {
    renderer.toast('Здесь уже есть крюк', '#ccc');
    return;
  }
  toHost('piton', { x: Math.round(me.x), y: Math.round(me.y) });
  renderer.toast('Крюк забит: поймает при срыве', '#f2c43d');
  sfx(1200, 0.05, 'square', 0.04);
  setTimeout(() => sfx(1500, 0.05, 'square', 0.03), 70);
}

function handle(e) {
  switch (e.type) {
    case 'jump':
      sfx(300, 0.12, 'triangle', 0.05, 2);
      break;
    case 'land':
      if (e.hurt > 0) {
        renderer.toast(`Ушиб! −${e.hurt} к выносливости`, '#ff8a8a');
        sfx(120, 0.2, 'sawtooth', 0.05, 0.5);
        buzz('heavy');
      } else sfx(180, 0.05, 'triangle', 0.04);
      break;
    case 'slip':
      renderer.toast('Сил нет — срываешься!', '#ff8a8a');
      sfx(500, 0.4, 'sawtooth', 0.04, 0.3);
      break;
    case 'rope':
      renderer.toast('Крюк удержал!', '#f2c43d');
      sfx(900, 0.1, 'square', 0.04, 0.7);
      buzz('medium');
      break;
    case 'caught': {
      const who = remotes.get(e.by);
      room.sendTo(e.by, 'catch', {});
      renderer.toast(`${who?.name ?? 'Напарник'} подхватывает тебя!`, '#9be15d');
      sfx(700, 0.12, 'triangle', 0.05, 1.3);
      buzz('medium');
      break;
    }
    case 'berry':
      renderer.toast('Ягоды! Силы +45, травма −10', '#ff9db0');
      sfx(880, 0.1, 'triangle', 0.05, 1.5);
      break;
    case 'camp':
      renderer.toast(`Лагерь ${e.i}! Силы восстановлены`, '#ffa21f');
      sfx(523, 0.25, 'triangle', 0.06, 1.5);
      toHost('camp', { i: e.i });
      break;
    case 'summit':
      renderer.toast('ВЕРШИНА!', '#fff');
      sfx(784, 0.5, 'triangle', 0.07, 1.5);
      buzz('success');
      toHost('summit');
      break;
    case 'ghost':
      renderer.toast('Мгла забрала тебя…', '#d9c8ff');
      renderer.toast('Друзья вернут тебя у лагеря', '#d9c8ff');
      sfx(200, 0.6, 'sine', 0.06, 0.4);
      buzz('error');
      toHost('ghost');
      break;
  }
}

// ---------- main loop ----------
let last = performance.now();
let menuT = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  input.poll();
  const others = [...remotes.values()];

  if (running && me && room) {
    const st = room.state;
    const fogY = currentFog();
    const wind = windAt(gameTime(), me.y);
    const events = [];
    if (input.piton) placePiton();
    me.update(dt, {
      input,
      fogY,
      wind,
      buddies: others.filter((o) => now - (o.seen ?? 0) < 3000),
      pitons: st.pitons ?? [],
      events,
    });
    me.moving = Math.hypot(input.x, input.y) > 0.15 && (me.mode === 'climb' || me.mode === 'stand' || me.mode === 'summit');
    events.forEach(handle);

    for (const o of others) {
      const k = Math.min(1, dt * 12);
      o.x += (o.tx - o.x) * k;
      o.y += (o.ty - o.y) * k;
      o.anim += dt;
    }

    for (const r of rocks) {
      r.y += r.vy * dt;
      if (!r.hit && me.alive && me.mode !== 'summit' && Math.hypot(r.x - me.x, r.y - (me.y + 14)) < 17) {
        r.hit = true;
        me.knock(Math.sign(me.x - r.x) || 1);
        renderer.toast('Камнепад! Держись!', '#ff8a8a');
        sfx(90, 0.25, 'sawtooth', 0.06, 0.5);
        buzz('heavy');
      }
    }
    rocks = rocks.filter((r) => r.y > CAMPS[1] + 4);

    sendAcc += dt;
    if (sendAcc >= SEND_EVERY && !room.solo) {
      sendAcc = 0;
      room.send(
        'p',
        { x: Math.round(me.x), y: Math.round(me.y), m: CODE[me.mode], f: me.face, s: Math.round((me.st / 100) * 20) / 20 },
        { reliable: false },
      );
    }
    renderer.follow(me.y + 40, dt);
    renderer.draw(dt, world, me, others, {
      fogY,
      wind,
      pitons: st.pitons ?? [],
      rocks,
      time: gameTime(),
      hud: true,
      myColor: colorFor(room.me.id),
    });
  } else {
    // Menu / lobby backdrop: drift slowly up and down the mountain.
    menuT += dt;
    renderer.camY = (0.5 - 0.5 * Math.cos(menuT * 0.06)) * (TOP - 300) + 200;
    renderer.draw(dt, world, null, [], { fogY: -1000, wind: 0, pitons: [], rocks: [], time: 0, hud: false });
  }
  input.consume();
  requestAnimationFrame(frame);
}
show('#menu');
// Opened from a Telegram invite: go straight into the friend's room.
if (startRoom()) $('#join').click();
requestAnimationFrame(frame);

// For debugging in the console.
window.teak = { get me() { return me; }, get room() { return room; }, get world() { return world; }, renderer, remotes, METERS };
