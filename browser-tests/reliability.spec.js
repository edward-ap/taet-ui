import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => { await page.goto('/browser-tests/recipes.html'); });

test('Nested silent writes win over rejected input and agree with submit', async ({ page }) => {
  await page.evaluate(async () => {
    const { Form, TextInput, SelectInput } = await import('taet-ui');
    const text = new TextInput({ name: 'code', value: 'old' });
    const choice = new SelectInput({ name: 'choice', value: 'old' });
    choice.data.parse(['old', 'new', 'fixed'].map(id => ({ id, text: id })));
    const form = new Form('#root', { onSubmit: e => { window.submitted = e.value; } }).row(text, choice);
    window.submitForm = () => { form.submit(); form.destroy(); return window.submitted; };
    for (const field of [text, choice]) field.events.once('beforeChange', e => {
      e.cancel = true;
      field.value.set('fixed', { silent: true });
    });
  });
  const input = page.locator('#root input');
  await input.press('End');
  await input.press('x');
  await page.locator('select').selectOption({ label: 'new' });
  await expect(input).toHaveValue('fixed');
  await expect(page.locator('option:checked')).toHaveText('fixed');
  expect(await page.evaluate(() => window.submitForm())).toEqual({ code: 'fixed', choice: 'fixed' });
});

test('Remount and partial clear preserve live, vetoed fields', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Form, TextInput } = await import('taet-ui');
    const field = new TextInput({ name: 'name', value: 'default' });
    const form = new Form({ initialValue: { name: 'initial' } }).row(field, new TextInput({ name: 'other' }));
    form.value.set({ name: 'live' }, { silent: true });
    form.mount('#root');
    const initial = field.getFocusElement().value;
    field.value.set('user');
    form.mount('#root');
    form.events.on('beforeChildRemove', e => { if (e.control === field) e.cancel = true; });
    form.clear();
    const state = { initial, connected: field.element?.isConnected, value: form.value.get(),
      inputs: [...document.querySelectorAll('#root input')].map(x => x.value), ok: form.submit() };
    form.destroy();
    return state;
  });
  expect(result).toEqual({ initial: 'live', connected: true, value: { name: 'user' }, inputs: ['user'], ok: true });
});

test('Update one native option in place, then rebuild on ID change', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { SelectInput } = await import('taet-ui');
    const field = new SelectInput('#root', { name: 'item', value: 17 });
    field.data.parse(Array.from({ length: 1000 }, (_, id) => ({ id, text: 'Item ' + id })));
    const select = document.querySelector('#root select');
    const original = [...select.options];
    field.data.update(17, { text: 'Changed' }, { silent: true });
    const state = { stable: original.every((o, i) => o === select.options[i]),
      selected: field.value.get(), label: select.selectedOptions[0].textContent };
    field.data.update(999, { id: 1001, text: 'Last' });
    field.value.set(1001);
    state.last = select.selectedOptions[0].textContent;
    field.destroy();
    return state;
  });
  expect(result).toEqual({ stable: true, selected: 17, label: 'Changed', last: 'Last' });
});

test('Remote load failures clear busy state, veto and undo keep the accepted page', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { Grid, gridEditors, GridDataProvider } = await import('/src/ui/grid-api.js');
    const dataProvider = new GridDataProvider(({ page }) => ({
      items: [{ id: page, name: 'page ' + page }], totalCount: page * 10
    }));
    const grid = new Grid({ columns: [{ id: 'name', editor: gridEditors.text() }], dataProvider });
    grid.mount('#root');
    grid.events.once('remoteLoadStart', () => { throw Error('failed start'); });
    const start = await grid.reloadRemote().catch(e => e.message);
    const busy = grid.element.hasAttribute('aria-busy') || grid.element.classList.contains('dui-grid--loading');
    await grid.reloadRemote({ page: 1 });
    const cell = { rowId: 1, columnId: 'name' };
    grid.setCellRanges({ anchor: cell, focus: cell });
    const pasted = grid.pasteClipboardText('edited');
    await grid.reloadRemote({ page: 2 });
    const undo = grid.undo();
    grid.data.events.once('beforeChange', e => { e.cancel = true; });
    const veto = await grid.reloadRemote({ page: 3 }).catch(e => e.name);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const state = { start, busy, pasted, undo, veto, total: grid.remoteTotalCount,
      displayed: grid.element.innerText.includes('page 2'), id: grid.view.all()[0].id };
    grid.destroy();
    dataProvider.destroy();
    return state;
  });
  expect(result).toEqual({ start: 'failed start', busy: false, pasted: true, undo: false,
    veto: 'AbortError', total: 20, displayed: true, id: 2 });
});

test('Both command spellings work in text inputs and explicit denial wins', async ({ page }) => {
  await page.evaluate(async () => {
    const { TextInput, CommandRegistry, ShortcutManager } = await import('taet-ui');
    const field = new TextInput('#root', { name: 'code' });
    const commands = new CommandRegistry();
    const seen = [];
    commands.register('alias', { shortcut: 'Ctrl+Enter', allowInTextInput: true, run: () => seen.push('alias') });
    commands.register('save', { shortcut: 'Ctrl+Shift+Enter', allowShortcutInTextInput: true, run: () => seen.push('save') });
    commands.register('deny', { shortcut: 'Ctrl+K', allowShortcutInTextInput: false, allowInTextInput: true,
      run: () => seen.push('deny') });
    const keys = new ShortcutManager({ commands });
    keys.bindCommands();
    window.finish = () => { keys.destroy(); commands.destroy(); field.destroy(); return seen; };
  });
  const input = page.locator('#root input');
  await input.press('Control+Enter');
  await input.press('Control+Shift+Enter');
  await input.press('Control+k');
  expect(await page.evaluate(() => window.finish())).toEqual(['alias', 'save']);
});

test('Command toolbar recipe handles Save inside its own screen', async ({ page }) => {
  await page.evaluate(async () => {
    const { EventBus, TextInput } = await import('/src/ui/all.js');
    const { createCommandToolbar } = await import('/examples/ai-recipes/04-toolbar-commands.js');
    const events = new EventBus();
    let saves = 0;
    const owner = createCommandToolbar('#root', { events, isDirty: () => true, save: () => ++saves });
    owner.screen.add(new TextInput({ name: 'editor' }));
    window.finish = () => { owner.destroy(); events.destroy(); return saves; };
  });
  await page.locator('#root input').press('Control+s');
  expect(await page.evaluate(() => window.finish())).toBe(1);
});

test('Identical empty pages still refresh the remote total before remoteLoad', async ({ page }) => {
  const totals = await page.evaluate(async () => {
    const { Grid, GridDataProvider } = await import('/src/ui/grid-api.js');
    const dataProvider = new GridDataProvider(({ page }) => ({ items: [], totalCount: page * 5 }));
    const grid = new Grid({ columns: [{ id: 'name' }], statusBar: true, dataProvider });
    grid.mount('#root');
    const totals = [];
    grid.events.on('remoteLoad', () => totals.push(grid.element.querySelector('.dui-grid__status-total').textContent));
    await grid.reloadRemote({ page: 1 });
    await grid.reloadRemote({ page: 2 });
    grid.destroy();
    dataProvider.destroy();
    return totals;
  });
  expect(totals).toEqual(['Total 5', 'Total 10']);
});
