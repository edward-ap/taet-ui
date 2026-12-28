import { test, expect } from '@playwright/test';

for (const kind of ['TimeInput', 'DateTimeInput']) {
  test(`${kind} Cancel restores latest committed value after an API write`, async ({ page }) => {
    await page.goto('/browser-tests/recipes.html');
    await page.evaluate(async kind => {
      const ui = await import('/src/ui/inputs.js');
      window.field = new ui[kind]('#root', { value: kind === 'TimeInput' ? '14:30' : '2026-09-06T14:30' });
    }, kind);
    const input = page.locator('#root input');
    await input.press('Alt+ArrowDown');
    await page.locator('.dui-time-picker__wheel').first().getByRole('button', { name: '16', exact: true }).click();
    const latest = kind === 'TimeInput' ? '18:45' : '2026-09-08T18:45';
    await page.evaluate(value => field.value.set(value, { silent: true }), latest);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(input).toHaveValue(latest.replace('T', ' '));
    expect(await page.evaluate(() => field.value.get())).toBe(latest);
    await page.evaluate(() => field.destroy());
  });
}

for (const kind of ['DateInput', 'TimeInput', 'DateTimeInput']) {
  test(`${kind} picker value phases stop work and release DOM on teardown`, async ({ page }) => {
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto('/browser-tests/recipes.html');
    const actions = kind === 'DateInput' ? ['clear', 'day'] : kind === 'TimeInput' ? ['ok', 'step'] : ['ok'];
    for (const action of actions) for (const phase of ['beforeChange', 'change', 'afterChange']) {
      await page.evaluate(async ({ kind, phase }) => {
        const ui = await import('/src/ui/inputs.js');
        window.field = new ui[kind]('#root', { value: kind === 'TimeInput' ? '14:30' : kind === 'DateInput' ? '2026-09-06' : '2026-09-06T14:30' });
        window.seen = [];
        field.events.on(phase, () => field.destroy());
        // Detect post-destroy work, including rendering into detached retained picker DOM.
        for (const name of ['_renderPicker', '_closePicker', '_hidePicker']) {
          const original = field[name];
          if (original) field[name] = function (...args) {
            if (this.destroyed) seen.push(name);
            return original.apply(this, args);
          };
        }
      }, { kind, phase });
      await page.locator('#root input').press('Alt+ArrowDown');
      if (action === 'clear') await page.getByRole('button', { name: 'Clear', exact: true }).click();
      else if (action === 'day') await page.locator('.dui-date-picker .dui-date-time-picker__day:not(.dui-muted)').filter({ hasText: /^7$/ }).click();
      else if (action === 'step') await page.getByRole('button', { name: 'Increase time', exact: true }).click();
      else {
        await page.locator('.dui-time-picker__wheel').first().getByRole('button', { name: '16', exact: true }).click();
        await page.getByRole('button', { name: 'OK', exact: true }).click();
      }
      await expect(page.locator('#root .dui-control')).toHaveCount(0);
      await expect(page.locator('.dui-time-picker, .dui-date-time-picker')).toHaveCount(0);
      expect(await page.evaluate(() => seen)).toEqual([]);
      expect(await page.evaluate(() => field._picker)).toBeNull();
    }
    expect(errors).toEqual([]);
  });
}

for (const kind of ['DateInput', 'DateTimeInput']) {
  test(`${kind} calendar opens on committed month after load, edit, navigation and reset`, { tag: '@input-editing' }, async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-28T12:00:00'));
    await page.goto('/browser-tests/recipes.html');
    const canonical = date => kind === 'DateInput' ? date : date + 'T18:45';
    await page.evaluate(async kind => {
      const ui = await import('/src/ui/all.js');
      window.field = new ui[kind]({ name: 'when' });
      window.owner = new ui.Form().row(field); owner.mount('#root');
      window.changes = [];
      field.events.on('change', e => changes.push(e.newValue));
    }, kind);
    const input = page.locator('#root input');
    const button = page.locator('#root .dui-date-time-input__button');
    const popup = page.locator('.dui-date-time-picker');
    const title = popup.locator('.dui-date-time-picker__title');
    const active = popup.locator('.dui-date-time-picker__day.dui-active');
    const today = popup.locator('.dui-date-time-picker__day.dui-today');
    async function check(month, day, value, open = () => button.click()) {
      const before = await page.evaluate(() => ({ value: field.value.get(), dirty: field.isDirty(), changes: [...changes] }));
      await open();
      await expect(popup).toBeVisible();
      await expect(title).toHaveText(month);
      await expect(active).toHaveText(day);
      await expect(active).not.toHaveClass(/dui-muted/);
      expect(await page.evaluate(() => ({ value: field.value.get(), dirty: field.isDirty(), changes }))).toEqual(before);
      expect(before.value).toBe(value);
    }
    async function close() { await page.keyboard.press('Escape'); await expect(popup).toBeHidden(); }
    const loaded = canonical('2025-11-17');
    await page.evaluate(value => { owner.value.set({ when: value }, { silent: true }); owner.setCleanValue(); }, loaded);
    await check('November 2025', '17', loaded);
    await popup.getByRole('button', { name: 'Next month' }).click();
    await expect(title).toHaveText('December 2025');
    await close();
    await check('November 2025', '17', loaded, () => input.press('Alt+ArrowDown'));
    await close();
    const typed = canonical('2026-12-09');
    await input.fill(typed.replace('T', ' '));
    await check('December 2026', '9', typed);
    await expect(today).toHaveText('28');
    await expect(today).not.toHaveClass(/dui-active/);
    await close();
    await page.evaluate(() => field.value.reset({ silent: true }));
    await check('November 2025', '17', loaded);
    await close();
    if (kind === 'DateTimeInput') {
      const partial = '2024-02-29T12:';
      await page.evaluate(value => field.value.set(value, { silent: true }), partial);
      await check('February 2024', '29', partial);
      await expect(popup.locator('.dui-time-picker__wheel .dui-active')).toHaveCount(0);
      await popup.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(input).toHaveValue('2024-02-29 12:');
    }
    await page.evaluate(() => field.value.set('', { silent: true }));
    await button.click();
    await expect(title).toHaveText('December 2026');
    await expect(today).toHaveText('28');
    await expect(input).toHaveValue('');
    expect(await page.evaluate(() => field.value.get())).toBe('');
    await close();
    await page.evaluate(() => owner.destroy());
  });
}

for (const kind of ['TimeInput', 'DateTimeInput']) {
  for (const hourMode of ['0-23', '1-24', '12']) {
    test(`${kind} ${hourMode} opens with exact off-step minute and selected hour visible`, { tag: '@input-editing' }, async ({ page }) => {
      await page.goto('/browser-tests/recipes.html');
      const canonical = time => kind === 'TimeInput' ? time : '2025-11-17T' + time;
      await page.evaluate(async ({ kind, hourMode, value }) => {
        const ui = await import('/src/ui/inputs.js');
        window.field = new ui[kind]('#root', { hourMode, stepMinutes: 15, value });
        window.changes = [];
        field.events.on('change', e => changes.push(e.newValue));
      }, { kind, hourMode, value: canonical('23:47') });
      const input = page.locator('#root input');
      const button = page.locator('#root .dui-date-time-input__button');
      const popup = page.locator(kind === 'TimeInput' ? '.dui-time-picker' : '.dui-date-time-picker');
      const wheels = popup.locator('.dui-time-picker__wheel');
      async function check(hour, minute, value, open = () => button.click()) {
        await open();
        await expect(popup).toBeVisible();
        const selected = wheels.locator('.dui-active');
        await expect(selected).toHaveText([hour, minute]);
        expect(await selected.evaluateAll(items => items.every(item => {
          const box = item.getBoundingClientRect(), wheel = item.parentElement.getBoundingClientRect();
          return box.top >= wheel.top - 1 && box.bottom <= wheel.bottom + 1;
        }))).toBe(true);
        expect(await page.evaluate(() => ({ value: field.value.get(), changes }))).toEqual({ value, changes: [] });
      }
      await check(hourMode === '12' ? '11' : '23', '47', canonical('23:47'));
      if (hourMode === '12') await expect(popup.locator('.dui-time-picker__modes .dui-active')).toHaveText('PM');
      await popup.getByRole('button', { name: 'Cancel', exact: true }).click();
      await page.evaluate(value => field.value.set(value, { silent: true }), canonical('08:15'));
      await check('08', '15', canonical('08:15'), () => input.press('Alt+ArrowDown'));
      if (hourMode === '12') await expect(popup.locator('.dui-time-picker__modes .dui-active')).toHaveText('AM');
      await popup.getByRole('button', { name: 'OK', exact: true }).click();
      expect(await page.evaluate(() => ({ value: field.value.get(), changes }))).toEqual({ value: canonical('08:15'), changes: [] });
      await page.evaluate(value => field.value.set(value, { silent: true }), canonical('00:47'));
      await check(hourMode === '12' ? '12' : hourMode === '1-24' ? '24' : '00', '47', canonical('00:47'));
      await wheels.first().getByRole('button', { name: '02', exact: true }).click();
      await expect(wheels.locator('.dui-active')).toHaveText(['02', '47']);
      expect(await page.evaluate(() => field.value.get())).toBe(canonical('00:47'));
      await popup.getByRole('button', { name: 'Cancel', exact: true }).click();
      expect(await page.evaluate(() => ({ value: field.value.get(), changes }))).toEqual({ value: canonical('00:47'), changes: [] });
      await page.evaluate(() => field.destroy());
    });
  }
}
