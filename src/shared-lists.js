const prefix = 'Ennroll/list/1 ';
const limit = 32;

export function packList({ name, items }, id = crypto.randomUUID()) {
  const chars = Array.from(JSON.stringify([name, items]));
  const count = Math.ceil(chars.length / 900);
  if (count > limit) throw Error('Liste çok uzun. Paylaşmak için daha küçük listelere ayırın.');
  return Array.from({length: count}, (_, i) =>
    prefix + [id, i, count, chars.slice(i * 900, (i + 1) * 900).join('')].join(' ') + '.');
}

export function copyName(name, saved) {
  const taken = new Set(saved.map(list => list.name.trim().toLowerCase()));
  let result = name.trim();
  for (let i = 2; taken.has(result.toLowerCase()); i++) result = name.trim() + ' (' + i + ')';
  return result;
}

export function createShelf() {
  const pending = new Map();
  const lists = [];
  let room;
  return {
    lists,
    sync(id) {
      if (room === id) return;
      room = id;
      lists.length = 0;
      pending.clear();
    },
    receive(msg, me, users) {
      if (msg.room_id !== room || !msg.text.startsWith(prefix)) return false;
      const match = /^([a-f0-9-]{36}) (\d{1,2}) (\d{1,2}) ([\s\S]+)\.$/.exec(msg.text.slice(prefix.length));
      if (!match) return false;
      if (msg.from === me) return true;
      const author = users.find(u => u.id === msg.from);
      const [, id, index, total, data] = match;
      if (!author || msg.to !== me || +index >= +total || +total > limit || msg.text.length > 2000) return true;
      const key = msg.from + '/' + id;
      if (!pending.has(key)) {
        if (pending.size >= 32) pending.delete(pending.keys().next().value);
        pending.set(key, Array(+total).fill(null));
      }
      const parts = pending.get(key);
      if (parts.length !== +total) return true;
      parts[+index] = data;
      if (parts.includes(null)) return true;
      pending.delete(key);
      try {
        const [name, items] = JSON.parse(parts.join(''));
        if (typeof name !== 'string' || !name.trim() || !Array.isArray(items) ||
            !items.length || !items.every(s => typeof s === 'string' && s.trim())) return true;
        const previous = lists.findIndex(l => l.owner === msg.from && l.name === name);
        if (previous >= 0) lists.splice(previous, 1);
        lists.unshift({ name, items, owner: msg.from, sharedBy: author.name });
        lists.splice(30);
        return lists[0];
      } catch { return true; }
    }
  };
}
