import { test, expect } from '@playwright/test';

for (const alias of ['search', 'filter']) {
  test(`SelectInput ${alias} enables a searchable popup`, async ({ page }) => {
    await page.goto('/browser-tests/recipes.html');
    await page.evaluate(async alias => {
      const { SelectInput } = await import('/src/ui/inputs.js');
      window.select = new SelectInput('#root', { [alias]: true });
      select.data.parse([{ id: 1, text: 'One' }, { id: 2, text: 'Two' }]);
    }, alias);
    await page.getByRole('combobox').click();
    await page.locator('.dui-dropdown-list__search').fill('two');
    await expect(page.getByRole('option')).toHaveCount(1);
    await page.getByRole('option', { name: 'Two' }).click();
    expect(await page.evaluate(() => select.value.get())).toBe(2);
    await page.evaluate(() => select.destroy());
  });
}

for (const mode of ['native', 'popup']) {
  test(`SelectInput ${mode} selection tolerates teardown in each value phase`, async ({ page }) => {
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto('/browser-tests/recipes.html');
    for (const phase of ['beforeChange', 'change', 'afterChange']) {
      await page.evaluate(async ({ mode, phase }) => {
        const { SelectInput } = await import('/src/ui/inputs.js');
        window.select = new SelectInput('#root', { value: 1, searchable: mode === 'popup' });
        select.data.parse([{ id: 1, text: 'One' }, { id: 2, text: 'Two' }]);
        window.phases = [];
        for (const name of ['beforeChange', 'change', 'afterChange', 'dirtyChange']) {
          select.events.on(name, event => { phases.push(name); if (name === phase) event.source.destroy(); });
        }
      }, { mode, phase });
      if (mode === 'native') await page.locator('select').selectOption({ label: 'Two' });
      else {
        await page.getByRole('combobox').click();
        await page.getByRole('option', { name: 'Two', exact: true }).click();
      }
      await expect(page.locator('#root .dui-select-input')).toHaveCount(0);
      await expect(page.locator('.dui-dropdown-list__popup')).toHaveCount(0);
      expect(await page.evaluate(() => select.value.get())).toBe(phase === 'beforeChange' ? 1 : 2);
      expect(await page.evaluate(() => phases)).toEqual(['beforeChange', 'change', 'afterChange'].slice(0,
        ['beforeChange', 'change', 'afterChange'].indexOf(phase) + 1));
    }
    expect(errors).toEqual([]);
  });
}

test('SelectInput keyboard opening stops when open listener destroys the control', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/browser-tests/recipes.html');
  await page.evaluate(async () => {
    const { SelectInput } = await import('/src/ui/inputs.js');
    const select = new SelectInput('#root', { searchable: true });
    select.data.parse([{ id: 1, text: 'One' }]);
    select.events.on('open', () => select.destroy());
  });
  await page.getByRole('combobox').press('ArrowDown');
  await expect(page.locator('#root .dui-select-input')).toHaveCount(0);
  await expect(page.locator('.dui-dropdown-list__popup')).toHaveCount(0);
  expect(errors).toEqual([]);
});

const choiceRows = Array.from({ length: 80 }, (_, i) => ({ id: i + 1, text: 'Choice ' + String(i + 1).padStart(2, '0') }));
choiceRows.push({ id: '72', text: 'String 72' });

for (const [kind, searchable] of [['SelectInput', true], ['DropDownList', false], ['DropDownList', true], ['MultiSelectDropDown', false], ['MultiSelectDropDown', true]]) {
  test(`${kind} searchable=${searchable} reopens on stored selection from Form`, { tag: '@input-editing' }, async ({ page }) => {
    await page.goto('/browser-tests/recipes.html');
    const multiple = kind === 'MultiSelectDropDown';
    const initial = multiple ? [72, '72'] : 72;
    const latest = multiple ? [24, '72'] : 24;
    await page.evaluate(async ({ kind, searchable, initial, rows }) => {
      const ui = await import('/src/ui/all.js');
      window.field = new ui[kind]({ name: 'choice', label: 'Choice', searchable, popupHeight: 140 });
      window.owner = new ui.Form().row(field); owner.mount('#root');
      window.changes = [];
      field.events.on('change', e => changes.push(e.newValue));
      owner.value.set({ choice: initial }, { silent: true });
      field.data.parse(rows, { silent: true });
      owner.setCleanValue();
    }, { kind, searchable, initial, rows: choiceRows });
    const combo = page.getByRole('combobox', { name: 'Choice' });
    const openButton = page.getByRole('button', { name: 'Open list', exact: true });
    const popup = page.locator('.dui-dropdown-list__popup');
    const list = popup.getByRole('listbox');
    const selected = list.locator('[aria-selected="true"]');
    const active = list.locator('.dui-active');
    async function check(value, texts, open = () => openButton.click()) {
      const before = await page.evaluate(() => ({ value: field.value.get(), dirty: field.isDirty(), changes: [...changes] }));
      await open();
      await expect(list).toBeVisible();
      await expect(selected).toHaveText(texts);
      await expect(active).toHaveText(texts[0]);
      expect(await active.evaluate(row => {
        const list = row.parentElement;
        const item = row.getBoundingClientRect(), viewport = list.getBoundingClientRect();
        const popup = list.parentElement.getBoundingClientRect();
        return viewport.bottom <= popup.bottom + 1 && item.top >= viewport.top - 1 &&
          item.bottom <= viewport.bottom + 1 && list.scrollTop > 0;
      })).toBe(true);
      expect(await page.evaluate(() => ({ value: field.value.get(), dirty: field.isDirty(), changes }))).toEqual(before);
      expect(before.value).toEqual(value);
      const expectedDisplay = multiple ? texts.join('') : texts[0];
      await expect(combo.locator('.dui-dropdown-list__display-text')).toHaveText(expectedDisplay);
    }
    async function close() { await page.keyboard.press('Escape'); await expect(popup).toBeHidden(); }
    await check(initial, multiple ? ['Choice 72', 'String 72'] : ['Choice 72']);
    if (searchable) {
      const search = popup.locator('.dui-dropdown-list__search');
      const matchingSearch = multiple ? '72' : 'Choice 72';
      await search.fill(matchingSearch);
      await expect(selected).toHaveText(multiple ? ['Choice 72', 'String 72'] : ['Choice 72']);
      await close();
      await openButton.click();
      await expect(search).toHaveValue(matchingSearch);
      await expect(selected).toHaveText(multiple ? ['Choice 72', 'String 72'] : ['Choice 72']);
      await search.fill('Choice 01');
      await expect(list.getByRole('option')).toHaveCount(1);
      await expect(selected).toHaveCount(0);
      await close();
    } else {
      await combo.press('Home');
      await expect(active).toHaveText('Choice 01');
      await close();
    }
    await page.evaluate(value => owner.value.set({ choice: value }, { silent: true }), latest);
    await check(latest, multiple ? ['Choice 24', 'String 72'] : ['Choice 24'], () => combo.press('Alt+ArrowDown'));
    if (searchable) await expect(popup.locator('.dui-dropdown-list__search')).toHaveValue('');
    await close();
    await page.evaluate(() => { field.setFilter('Choice 01', { silent: true }); });
    await openButton.click();
    await expect(list.getByRole('option')).toHaveCount(1);
    await expect(selected).toHaveCount(0);
    if (searchable) await expect(popup.locator('.dui-dropdown-list__search')).toHaveValue('Choice 01');
    expect(await page.evaluate(() => field.value.get())).toEqual(latest);
    await close();
    await openButton.click();
    await expect(list.getByRole('option')).toHaveCount(1);
    await expect(selected).toHaveCount(0);
    await close();
    await page.evaluate(() => { field.setFilter('', { silent: true }); field.value.reset({ silent: true }); });
    await check(initial, multiple ? ['Choice 72', 'String 72'] : ['Choice 72']);
    await close();
    await page.evaluate(() => field.value.clear({ silent: true }));
    await openButton.click();
    await expect(selected).toHaveCount(0);
    await expect(active).toHaveText('Choice 01');
    expect(await list.evaluate(el => el.scrollTop)).toBe(0);
    expect(await page.evaluate(() => ({ value: field.value.get(), changes }))).toEqual({ value: multiple ? [] : '', changes: [] });
    await close();
    await page.evaluate(() => owner.destroy());
  });
}

test('native SelectInput honors typed values loaded before choices and silent reset', { tag: '@input-editing' }, async ({ page }) => {
  await page.goto('/browser-tests/recipes.html');
  await page.evaluate(async rows => {
    const { SelectInput, Form } = await import('/src/ui/all.js');
    window.field = new SelectInput({ name: 'choice', label: 'Choice', placeholder: 'Choose' });
    window.owner = new Form().row(field); owner.mount('#root');
    window.changes = [];
    field.events.on('change', e => changes.push(e.newValue));
    owner.value.set({ choice: '72' }, { silent: true });
    field.data.parse(rows, { silent: true });
    owner.setCleanValue();
  }, choiceRows);
  const select = page.getByRole('combobox', { name: 'Choice' });
  await expect(select.locator('option:checked')).toHaveText('String 72');
  await page.evaluate(() => field.value.set(72, { silent: true }));
  await expect(select.locator('option:checked')).toHaveText('Choice 72');
  await page.evaluate(() => field.value.reset({ silent: true }));
  await expect(select.locator('option:checked')).toHaveText('String 72');
  expect(await page.evaluate(() => ({ value: field.value.get(), dirty: field.isDirty(), changes }))).toEqual({ value: '72', dirty: false, changes: [] });
  await page.evaluate(() => owner.destroy());
});

for (const kind of ['ColorPicker', 'RGBColorPicker', 'CMYKColorPicker']) {
  test(`${kind} opens from latest Form-loaded color and preserves committed value`, { tag: '@input-editing' }, async ({ page }) => {
    await page.goto('/browser-tests/recipes.html');
    await page.evaluate(async kind => {
      const ui = await import('/src/ui/all.js');
      window.field = new ui[kind]({ name: 'color', label: 'Color', value: '#ff0000' });
      window.owner = new ui.Form().row(field); owner.mount('#root');
      window.changes = [];
      field.events.on('change', e => changes.push(e.newValue));
    }, kind);
    const button = page.getByRole('button', { name: 'Color', exact: true });
    const dialog = page.getByRole('dialog');
    const hex = dialog.getByRole('textbox', { name: 'Hex color' });
    for (const [value, hue, rgb, cmyk] of [['#00ff00', '120', [0,255,0], [100,0,100,0]], ['#0000ff', '240', [0,0,255], [100,100,0,0]]]) {
      await page.evaluate(value => owner.value.set({ color: value }, { silent: true }), value);
      await button.click();
      await expect(hex).toHaveValue(value);
      if (kind === 'ColorPicker') await expect(dialog.getByRole('slider', { name: 'Hue' })).toHaveValue(hue);
      else {
        const expected = kind === 'RGBColorPicker' ? rgb : cmyk;
        const names = kind === 'RGBColorPicker' ? ['Red', 'Green', 'Blue'] : ['Cyan', 'Magenta', 'Yellow', 'Black'];
        for (const [i, name] of names.entries()) {
          await expect(dialog.getByRole('slider', { name, exact: true })).toHaveValue(String(expected[i]));
        }
      }
      expect(await page.evaluate(() => ({ value: field.value.get(), changes }))).toEqual({ value, changes: [] });
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    }
    await page.evaluate(() => owner.destroy());
  });
}
