import { statusOf, statusLabel } from './presence.js';

export function createChat({ state, avatar, profile, refresh, send, error, playMessage }) {
  const panel = document.querySelector('#chat');
  const input = panel.querySelector('input');
  const form = panel.querySelector('form');
  const submit = form.querySelector('button');
  const log = panel.querySelector('#chat-log');
  const icon = panel.querySelector('.user-pill-avatar');
  const threads = new Map();
  let peer = null;

  function thread(id) {
    if (!threads.has(id)) threads.set(id, { messages: [], unread: 0, draft: '' });
    return threads.get(id);
  }

  function renderLog() {
    const { messages } = thread(peer.id);
    log.replaceChildren();
    if (!messages.length) {
      const hint = document.createElement('p');
      hint.textContent = 'İlk mesajı sen gönder. Sohbet geçmişi odadan ayrıldığında silinir.';
      log.append(hint);
    }
    for (const msg of messages) {
      const bubble = document.createElement('div');
      bubble.classList.toggle('mine', msg.from === state.myUserId);
      bubble.textContent = msg.text;
      const time = document.createElement('time');
      time.textContent = new Date(msg.sent_at).toLocaleTimeString('tr-TR', {
        hour: '2-digit', minute: '2-digit',
      });
      bubble.append(time);
      log.append(bubble);
    }
    log.scrollTop = log.scrollHeight;
  }

  function sync(users) {
    if (!peer) return;
    const online = users.find(u => u.id === peer.id);
    peer = online || { ...peer, status: 'offline' };
    avatar(icon, icon, peer);
    panel.querySelector('#chat-name').textContent = peer.name;
    panel.querySelector('#chat-status').textContent = statusLabel(statusOf(peer)) + ' · Profili gör';
    input.disabled = !online;
    submit.disabled = !online || !input.value.trim();
  }

  function open(user) {
    peer = user;
    const current = thread(peer.id);
    current.unread = 0;
    input.value = current.draft;
    panel.classList.remove('hidden');
    refresh();
    renderLog();
    input.focus();
  }

  function close() {
    if (!peer) return;
    peer = null;
    panel.classList.add('hidden');
    input.value = '';
    log.replaceChildren();
    refresh();
  }

  function receive(msg) {
    const me = state.myUserId;
    if (!me || msg.room_id !== state.roomState?.room_id || (msg.from !== me && msg.to !== me)) return;
    const id = msg.from === me ? msg.to : msg.from;
    const current = thread(id);
    current.messages.push(msg);
    if (current.messages.length > 200) current.messages.shift();
    if (peer?.id === id) {
      renderLog();
    } else if (msg.from !== me) {
      current.unread++;
      refresh();
    }
    // The server echoes our message only after routing it to the recipient.
    playMessage(msg.from === me ? 'sent' : 'received');
  }

  function decorate(pill, user) {
    pill.classList.toggle('chat-active', peer?.id === user.id);
    const count = threads.get(user.id)?.unread;
    if (!count) return;
    const badge = document.createElement('span');
    badge.className = 'chat-badge';
    badge.textContent = count > 99 ? '99+' : count;
    pill.append(badge);
    pill.setAttribute('aria-label', `${pill.dataset.tip}, ${count} okunmamış mesaj`);
  }

  panel.querySelector('#chat-profile').onclick = () => profile(peer);
  panel.querySelector('#chat-close').onclick = close;
  input.oninput = () => {
    thread(peer.id).draft = input.value;
    submit.disabled = !input.value.trim();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!peer || !text || input.disabled) return;
    const to = peer.id;
    const current = thread(to);
    current.draft = input.value = '';
    submit.disabled = true;
    input.focus();
    try {
      await send({ type: 'direct_message', to, text });
    } catch (err) {
      if (!current.draft) {
        current.draft = text;
        if (peer?.id === to) {
          input.value = text;
          submit.disabled = input.disabled;
        }
      }
      error(err);
    }
  };
  return { open, close, sync, receive, decorate, reset() { threads.clear(); close(); } };
}
