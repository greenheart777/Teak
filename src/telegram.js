// Telegram Mini App glue. Outside Telegram every function here quietly does the plain-browser thing.

/**
 * Link that opens this game inside Telegram, from BotFather (/newapp), e.g. https://t.me/teak_bot/play.
 * With it, "Позвать друзей" shares https://t.me/teak_bot/play?startapp=ROOMCODE and the friend lands in the room.
 * Can also be passed in the page URL: ?tgapp=https://t.me/teak_bot/play
 */
export const TG_APP_LINK = new URLSearchParams(location.search).get('tgapp') || '';

const tg = window.Telegram?.WebApp;
/** True only when the page was really opened by Telegram (the SDK also loads in a normal browser). */
export const inTelegram = !!tg?.initData;
const at = (v) => inTelegram && tg.isVersionAtLeast?.(v);
const mobile = inTelegram && ['android', 'android_x', 'ios'].includes(tg.platform);

export function initTelegram({ onInsets } = {}) {
  if (!inTelegram) return;
  tg.ready();
  tg.expand();
  // Dragging the joystick down must not swipe the app closed.
  if (at('7.7')) tg.disableVerticalSwipes();
  if (at('6.1')) {
    tg.setHeaderColor('#1a1838');
    tg.setBackgroundColor('#1a1838');
  }
  if (at('7.10')) tg.setBottomBarColor('#1a1838');
  if (at('8.0')) {
    if (mobile && !tg.isFullscreen) tg.requestFullscreen();
    if (mobile) tg.lockOrientation();
    for (const ev of ['fullscreenChanged', 'safeAreaChanged', 'contentSafeAreaChanged', 'viewportChanged']) tg.onEvent(ev, () => onInsets?.());
    tg.onEvent('fullscreenFailed', (e) => console.warn('[teak] fullscreen failed:', e?.error));
  }
  document.documentElement.classList.add('tg');
  onInsets?.();
}

/** In a normal mobile browser, go fullscreen on the first tap (Android Chrome; iOS Safari ignores it). */
export function browserFullscreen() {
  if (inTelegram || document.fullscreenElement || !matchMedia('(pointer: coarse)').matches) return;
  document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
}

export function tgName() {
  const u = inTelegram ? tg.initDataUnsafe?.user : null;
  if (!u) return '';
  return [u.first_name, u.last_name?.[0] ? `${u.last_name[0]}.` : ''].filter(Boolean).join(' ').slice(0, 16);
}

/** Room code from a t.me/...?startapp=CODE link. */
export function startRoom() {
  const p = inTelegram ? tg.initDataUnsafe?.start_param : null;
  return p && /^[A-Za-z0-9]{3,8}$/.test(p) ? p.toUpperCase() : '';
}

/** kind: light | medium | heavy | success | warning | error */
export function haptic(kind = 'light') {
  if (at('6.1')) {
    if (['success', 'warning', 'error'].includes(kind)) tg.HapticFeedback.notificationOccurred(kind);
    else tg.HapticFeedback.impactOccurred(kind);
    return;
  }
  const ms = { light: 10, medium: 30, heavy: 60, success: [40, 30, 40], warning: 80, error: 160 }[kind] ?? 20;
  navigator.vibrate?.(ms);
}

export function confirmBox(text) {
  if (at('6.2')) return new Promise((res) => tg.showConfirm(text, (ok) => res(!!ok)));
  return Promise.resolve(confirm(text));
}

/** Telegram's own back button (top-left). Pass null to hide it. */
let backHandler = null;
export function setBack(fn) {
  if (!at('6.1')) return;
  if (backHandler) tg.BackButton.offClick(backHandler);
  backHandler = fn;
  if (fn) {
    tg.BackButton.onClick(fn);
    tg.BackButton.show();
  } else tg.BackButton.hide();
}

/** Ask before closing the app while a climb is on. */
export function guardClose(on) {
  if (!at('6.2')) return;
  if (on) tg.enableClosingConfirmation();
  else tg.disableClosingConfirmation();
}

/** Invite friends to a room. Returns a status text for the button, or '' if nothing visible happened. */
export async function shareRoom(code, webUrl) {
  const text = `Полезли на гору вместе! Код комнаты: ${code}`;
  const link = TG_APP_LINK ? `${TG_APP_LINK}${TG_APP_LINK.includes('?') ? '&' : '?'}startapp=${code}` : webUrl;
  if (inTelegram) {
    tg.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`);
    return '';
  }
  try {
    if (navigator.share) {
      await navigator.share({ title: 'TEAK', text, url: link });
      return '';
    }
    await navigator.clipboard.writeText(`${text}\n${link}`);
    return 'Ссылка скопирована';
  } catch {
    return '';
  }
}
