import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DataStore, DataView, TreeDataView, Form, Panel, TextInput, SelectionModel } from 'taet-ui';
import { Grid, GridDataProvider, gridEditors } from 'taet-ui/grid';

for (const View of [DataView, TreeDataView]) {
  test(View.name + ' releases subscriptions when the first projection throws', t => {
    const data = new DataStore();
    t.after(() => data.destroy());
    data.parse([{ id: 1 }]);
    assert.throws(() => new View({ data, filter() { throw Error('bad predicate'); } }), /bad predicate/);
    const healthy = new View({ data });
    t.after(() => healthy.destroy());
    data.add({ id: 2 });
    assert.deepEqual(healthy.all(), data.all());
  });
}

test('A flat form cannot successfully submit two distinct fields under one key', t => {
  const home = new Form({ name: 'home' }).row(new TextInput({ name: 'city', value: 'Oslo' }));
  const office = new Form({ name: 'office' }).row(new TextInput({ name: 'city', value: 'Riga' }));
  const form = new Form();
  t.after(() => { form.destroy(); home.destroy(); office.destroy(); });
  assert.throws(() => form.row(home, office), /Duplicate Form field key: city/);
  assert.deepEqual(form.getItems(), []);
  assert.equal(home.parent, null);
  assert.equal(office.parent, null);
});

for (const Owner of [Form, Panel]) {
  test('Late fields in a nested ' + Owner.name + ' respect the outer namespace', t => {
    const child = new Owner({ name: 'child' });
    const form = new Form().row(child, new TextInput({ name: 'city' }));
    const late = new TextInput({ name: 'city' });
    t.after(() => { form.destroy(); late.destroy(); });
    assert.throws(() => child instanceof Form ? child.row(late) : child.addControl(late), /Duplicate Form field/);
    assert.equal(late.parent, null);
    assert.deepEqual(child.getItems(), []);
  });
}

test('Nested forms share reset values and replacement fields keep their own baseline', t => {
  const nested = new Form({ name: 'address' });
  const form = new Form({ initialValue: { city: 'Oslo' } }).row(nested);
  t.after(() => form.destroy());
  const city = new TextInput({ name: 'city', value: 'Riga' });
  nested.row(city);
  assert.equal(city.value.get(), 'Oslo');
  city.value.set('London');
  form.setCleanValue();
  nested.clearValues();
  assert.equal(form.isDirty(), true);
  nested.reset();
  assert.deepEqual(form.value.get(), { city: 'London' });
  assert.equal(form.isDirty(), false);
  nested.remove(city);
  nested.row(new TextInput({ name: 'city', value: 'Paris' }));
  form.value.set({ city: 'Rome' });
  form.reset();
  assert.deepEqual(nested.value.get(), { city: 'Paris' });
});

test('A failed value batch must not report changes in a later batch', t => {
  const a = new TextInput({ name: 'a' });
  const b = new TextInput({ name: 'b' });
  const form = new Form().row(a, b);
  t.after(() => form.destroy());
  b.events.once('beforeChange', () => { throw Error('rejected'); });
  assert.throws(() => form.value.set({ a: 'A', b: 'B' }), /rejected/);
  const paths = [];
  form.events.on('change', event => paths.push(...event.changes.map(change => change.path)));
  form.value.set({ b: 'retry' });
  assert.deepEqual(paths, ['b']);
});

test('Reordering oldItems on a change event must not edit the undo stack', t => {
  const data = new DataStore();
  t.after(() => data.destroy());
  data.parse([{ id: 1 }, { id: 2 }]);
  data.events.once('change', event => event.oldItems.reverse());
  data.batch(s => s.add({ id: 3 }));
  assert.equal(data.undo(), true);
  assert.deepEqual(data.all().map(row => row.id), [1, 2]);
});

test('After an undo and a new write, redo must not erase that write', t => {
  const s = new DataStore();
  t.after(() => s.destroy());
  s.parse([{ id: 1, n: 1 }]);
  s.batch(d => d.update(1, { n: 2 }));
  s.undo();
  s.update(1, { n: 3 });
  assert.equal(s.canRedo(), false);
});

function table(t) {
  const dataProvider = new GridDataProvider(({ page }) => ({
    items: [{ id: page, name: 'page ' + page }], totalCount: page * 10
  }));
  const grid = new Grid({ dataProvider, columns: [{ id: 'name', editor: gridEditors.text() }] });
  t.after(() => { grid.destroy(); dataProvider.destroy(); });
  return grid;
}

test('Undo cannot restore a different remote page after paste', async t => {
  const grid = table(t);
  await grid.reloadRemote({ page: 1 });
  const cell = { rowId: 1, columnId: 'name' };
  grid.setCellRanges({ anchor: cell, focus: cell });
  assert.equal(grid.pasteClipboardText('edited'), true);
  await grid.reloadRemote({ page: 2 });
  assert.equal(grid.undo(), false);
  assert.deepEqual(grid.view.all(), [{ id: 2, name: 'page 2' }]);
});

test('A vetoed remote import cannot publish a new total or a successful load', async t => {
  const grid = table(t);
  await grid.reloadRemote({ page: 1 });
  const loads = [];
  grid.events.on('remoteLoad', e => loads.push(e.response.page));
  grid.data.events.once('beforeChange', e => { e.cancel = true; });
  await assert.rejects(grid.reloadRemote({ page: 2 }), { name: 'AbortError' });
  assert.deepEqual({ loads, total: grid.remoteTotalCount, id: grid.view.all()[0].id },
    { loads: [], total: 10, id: 1 });
});

test('Cancelled provider normalizes a late loader failure to AbortError', async t => {
  let reject;
  const provider = new GridDataProvider(() => new Promise((_, fail) => { reject = fail; }));
  t.after(() => provider.destroy());
  const request = provider.request({});
  provider.destroy();
  const failure = Error('offline');
  reject(failure);
  await assert.rejects(request, error => error.name === 'AbortError' && error.cause === failure);
});

test('Throwing loading listener must not leave a provider busy', async t => {
  const provider = new GridDataProvider(() => ({ items: [] }));
  t.after(() => provider.destroy());
  provider.events.once('loading', () => { throw Error('loading failed'); });
  await assert.rejects(provider.request({}), /loading failed/);
  assert.equal(provider.loading, false);
});

test('Broken projections do not block healthy views of a committed mutation', t => {
  const data = new DataStore();
  const broken = new DataView({ data, filter() { throw Error('bad filter'); } });
  const flat = new DataView({ data });
  const tree = new TreeDataView({ data });
  t.after(() => { broken.destroy(); flat.destroy(); tree.destroy(); data.destroy(); });
  assert.throws(() => data.add({ id: 1 }, { silent: true }), /bad filter/);
  assert.deepEqual(flat.all(), data.all());
  assert.deepEqual(tree.all(), data.all());
});

test('History retains only edited spans and replays ID changes and deletions by reference', t => {
  const data = new DataStore({ historyRowLimit: 3 });
  t.after(() => data.destroy());
  const rows = Array.from({ length: 50 }, (_, id) => ({ id }));
  data.parse(rows);
  data.batch(s => s.update(21, { id: 99 }));
  const updated = data.get(99);
  data.batch(s => s.remove(18));
  assert.ok(data.undo());
  assert.equal(data.get(18), rows[18]);
  assert.ok(data.undo());
  assert.equal(data.get(21), rows[21]);
  assert.deepEqual(data.all(), rows);
  assert.ok(data.redo());
  assert.equal(data.get(99), updated);
  assert.ok(data.redo());
  assert.equal(data.all()[20], updated);
  data.batch(s => s.parse([{ id: 10 }]));
  assert.equal(data.canUndo(), false);
});

test('History limit evicts oldest steps, explicit clearing and disabled history work', t => {
  for (const historyLimit of [0, 2]) {
    const data = new DataStore({ historyLimit });
    t.after(() => data.destroy());
    for (const id of [1, 2, 3]) data.batch(s => s.add({ id }));
    assert.equal(data.undo(), Boolean(historyLimit));
    assert.equal(data.undo(), Boolean(historyLimit));
    assert.equal(data.undo(), false);
    assert.equal(data.clearHistory(), Boolean(historyLimit));
    assert.equal(data.redo(), false);
  }
  assert.throws(() => new DataStore({ historyRowLimit: -1 }), /historyRowLimit/);
});

test('Only accepted writes outside history invalidate the chain', t => {
  const data = new DataStore();
  t.after(() => data.destroy());
  data.batch(s => s.add({ id: 1 }));
  data.events.once('beforeChange', e => { e.cancel = true; });
  assert.equal(data.parse([]), false);
  assert.equal(data.update(1, {}), false);
  assert.throws(() => data.batch(s => { s.remove(1); throw Error('rollback'); }), /rollback/);
  assert.ok(data.undo());
  data.batch(s => s.add({ id: 2 }), { history: false });
  assert.equal(data.redo(), false);
  data.batch(s => s.add({ id: 3 }));
  data.events.once('beforeChange', e => { e.operation = 'batch'; });
  data.add({ id: 4 });
  assert.equal(data.undo(), false);
});

test('Deep tree filters run children first and preserve ancestor order', t => {
  const data = new DataStore();
  t.after(() => data.destroy());
  const count = 12000;
  data.parse(Array.from({ length: count }, (_, id) => ({ id, parentId: id ? id - 1 : null })));
  let next = count;
  const tree = new TreeDataView({ data, filter(row) {
    assert.equal(row.id, --next);
    return row.id === count - 1;
  } });
  t.after(() => tree.destroy());
  assert.equal(next, 0);
  assert.deepEqual(tree.all(), data.all());
  assert.equal(tree.getEntry(count - 1).level, count - 1);
});

test('Synchronous supersession during beforeChange cannot import the old response', async t => {
  const grid = table(t);
  const accepted = [];
  grid.data.events.on('invalidate', () => accepted.push([grid.data.all()[0].id, grid.remoteTotalCount]));
  let next;
  grid.data.events.once('beforeChange', () => { next = grid.reloadRemote({ page: 2 }); });
  await assert.rejects(grid.reloadRemote({ page: 1 }), { name: 'AbortError' });
  assert.equal((await next).page, 2);
  assert.deepEqual(accepted, [[2, 20]]);
});

test('A custom parse veto keeps the previous total, and teardown stops load delivery', async t => {
  const grid = table(t);
  const parse = grid.data.parse.bind(grid.data);
  grid.data.parse = (items, options) => items[0].id !== 2 && parse(items, options);
  await grid.reloadRemote({ page: 1 });
  await assert.rejects(grid.reloadRemote({ page: 2 }), { name: 'AbortError' });
  assert.equal(grid.remoteTotalCount, 10);
  grid.data.events.once('change', () => grid.destroy());
  await assert.rejects(grid.reloadRemote({ page: 3 }), { name: 'AbortError' });
});

test('Export indexes follow the projected order, including missing rows', t => {
  const grid = new Grid({ columns: [{ id: 'name' }, { id: 'rank', value: (_, index) => index }] });
  t.after(() => grid.destroy());
  grid.data.parse([{ id: 7, name: 'B' }, { id: 8, name: 'A' }]);
  grid.view.setSort((a, b) => b.id - a.id);
  const result = grid.exportData({ export({ rows, columns, getValue }) {
    return [...rows, { name: 'outside' }].map(item => columns.map(col => getValue(item, col)));
  } });
  assert.deepEqual(result, [['A', 0], ['B', 1], ['outside', -1]]);
});

test('Selection keeps first occurrence, signed zero and distinct references', t => {
  const model = new SelectionModel({ multiple: true });
  t.after(() => model.destroy());
  const a = {}, b = {};
  model.set([-0, 0, NaN, NaN, a, a, b]);
  assert.deepEqual(model.get(), [-0, NaN, a, b]);
  assert.equal(model.get()[2], a);
  assert.equal(model.get()[3], b);
});

test('Bulk composition checks the namespace once and reserves all slots before field initialization', t => {
  const form = new Form({ initialValue: { first: 'new' } });
  t.after(() => form.destroy());
  const first = new TextInput({ name: 'first' });
  const last = new TextInput({ name: 'last' });
  const getFields = form.getFields.bind(form);
  let scans = 0;
  form.getFields = () => { ++scans; return getFields(); };
  const set = first.value.set;
  first.value = { ...first.value, set(value, options) {
    assert.equal(last.parent, form);
    form.remove(last);
    return set(value, options);
  } };
  form.row(first, ...Array.from({ length: 200 }, (_, i) => new TextInput({ name: 'n' + i })), last);
  assert.equal(scans, 1);
  assert.equal(first.value.get(), 'new');
  assert.equal(last.destroyed, true);
  assert.equal(form.getFields().length, 201);
});

test('Reset during a same-name replacement does not replay the removed baseline', t => {
  const original = new TextInput({ name: 'name', value: 'old' });
  const replacement = new TextInput({ name: 'name', value: 'new' });
  const form = new Form().row(original);
  t.after(() => form.destroy());
  form.events.once('beforeReset', () => {
    form.remove(original);
    form.row(replacement);
    replacement.value.set('edited');
  });
  form.reset();
  assert.equal(replacement.value.get(), 'edited');
  form.reset();
  assert.equal(replacement.value.get(), 'new');
  assert.equal(form.isDirty(), false);
});

test('Clearing history inside a replay vetoes that stale replay without writing rows', t => {
  const data = new DataStore();
  t.after(() => data.destroy());
  data.batch(s => s.add({ id: 1 }));
  data.events.once('beforeChange', () => data.clearHistory());
  assert.equal(data.undo(), false);
  assert.deepEqual(data.all(), [{ id: 1 }]);
  assert.equal(data.canRedo(), false);
});

test('Invalidation delivers to surviving views before reporting all observer failures', t => {
  const data = new DataStore();
  const errors = [Error('one'), Error('two')];
  for (const error of errors) data.events.on('invalidate', () => { throw error; });
  const view = new DataView({ data });
  t.after(() => { view.destroy(); data.destroy(); });
  assert.throws(() => data.parse([{ id: 1 }]), error => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, errors);
    return true;
  });
  assert.equal(view.get(1), data.get(1));
});

test('A conflicting root sentinel is rejected without retaining the failed view', t => {
  const data = new DataStore();
  t.after(() => data.destroy());
  data.parse([{ id: 0 }]);
  assert.throws(() => new TreeDataView({ data, rootParentId: -0, filter: () => true }), /root marker/);
  assert.ok(data.add({ id: 1 }));
});

test('A stale custom loader rejection preserves the original failure as its cause', async t => {
  let reject;
  const dataProvider = { request: () => new Promise((_, fail) => { reject = fail; }) };
  const grid = new Grid({ columns: [{ id: 'name' }], dataProvider });
  t.after(() => grid.destroy());
  const request = grid.reloadRemote();
  grid.destroy();
  const failure = Error('offline');
  reject(failure);
  await assert.rejects(request, error => error.name === 'AbortError' && error.cause === failure);
});
