import test from 'node:test';
import assert from 'node:assert/strict';
import { packList, copyName, createShelf } from './shared-lists.js';

test('shared lists preserve emoji and whitespace, handle reordered parts and clear on room change', () => {
  const shelf = createShelf();
  shelf.sync('room');
  const items = ['🎲 '.repeat(1400) + 'son', 'b'];
  const parts = packList({ name: 'Oyun', items });
  assert.ok(parts.length > 1);
  for (const text of parts.reverse()) {
    assert.ok([...text].length <= 1000);
    shelf.receive({room_id:'room', from:'a', to:'b', text}, 'b', [{id:'a', name:'Ali'}]);
  }
  assert.deepEqual(shelf.lists[0].items, items);
  shelf.sync('other');
  assert.equal(shelf.lists.length, 0);
});

test('ordinary messages pass through and received copies never overwrite local lists', () => {
  const shelf = createShelf();
  shelf.sync('r');
  assert.equal(shelf.receive({room_id:'r', text:'selam'}, 'b', []), false);
  assert.equal(copyName('Oyun', [{name:'oyun'}, {name:'Oyun (2)'}]), 'Oyun (3)');
  assert.throws(() => packList({name:'a', items:['x'.repeat(30000)]}));
});
