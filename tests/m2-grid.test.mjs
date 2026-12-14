import assert from 'node:assert/strict';
import test from 'node:test';

import {assertClean, assertNoModal, loadHarbor} from './harbor-harness.mjs';

async function openLauncher(appCount = 57, options = {}) {
    const harness = await loadHarbor({appCount, ...options});
    const launcher = harness.createLauncher();
    launcher.open();
    assert.equal(harness.state.modalStack.length, 1);
    return {...harness, launcher, grid: launcher._grid};
}

function press(harness, symbol) {
    return harness.root().emit('captured-event', harness.event(
        harness.Clutter.EventType.KEY_PRESS, {symbol}));
}

test('installed apps and icons are lazy, then cached across 20 close/open cycles', async () => {
    const harness = await loadHarbor({appCount: 57});
    const {state, extension} = harness;
    extension.enable();
    assert.equal(state.installedReads, 0);
    assert.equal(state.iconsCreated, 0);
    assert.equal(state.appSystem.signals.size, 1);
    assert.equal(state.parentalControlsManager.signals.size, 1);
    const toggle = [...state.bindings.values()][0].callback;
    toggle();
    const actors = [...state.actors];
    assert.equal(state.installedReads, 1);
    assert.equal(state.iconsCreated, 57);
    for (let i = 0; i < 20; i++) {
        toggle();
        assertNoModal(state);
        toggle();
        assert.deepEqual(state.actors, actors);
        assert.equal(state.installedReads, 1);
        assert.equal(state.iconsCreated, 57);
    }
    extension.disable();
    assertClean(state);
});

test('grid reuse keeps icon work while rebuild and teardown cancel it before destroying cells', async () => {
    const harness = await openLauncher(2, {
        transformSource(filename, source) {
            if (!filename.endsWith('/launcher/pwaIcon.js'))
                return source;
            return `export function roundPwaIcon(_app, bin) {
                bin.iconLoadCancelled = false;
                return () => {
                    if (bin.destroyed) throw new Error('Cancelled after cell destruction');
                    bin.iconLoadCancelled = true;
                };
            }`;
        },
    });
    const {launcher, grid, state, makeApp} = harness;
    const bins = () => grid._buttons.map(button => button.children[0].children[0]);
    const original = bins();
    launcher.close();
    launcher.open();
    assert.ok(original.every(bin => !bin.iconLoadCancelled));
    state.apps.push(makeApp(2));
    state.appSystem.emit('installed-changed');
    assert.ok(original.every(bin => bin.iconLoadCancelled && bin.destroyed));
    const replacement = bins();
    launcher.destroy();
    assert.ok(replacement.every(bin => bin.iconLoadCancelled && bin.destroyed));
    assertClean(state);
});

test('four rows have explicit gaps and fit inside the viewport without overlapping', async () => {
    const harness = await loadHarbor({appCount: 28});
    const {state, makeApp} = harness;
    state.apps[0] = makeApp(0, {name: 'Boxes'});
    state.apps[1] = makeApp(1, {name: 'ArtCraft Launcher with an especially long display name'});
    const launcher = harness.createLauncher();
    launcher.open();
    const grid = launcher._grid;
    const constants = await harness.getModule('constants.js');
    const {GRID_ROWS, GRID_COLUMNS, GRID_CELL_HEIGHT, GRID_CELL_WIDTH, GRID_ROW_GAP} = constants;
    const expectedHeight = GRID_ROWS * GRID_CELL_HEIGHT + (GRID_ROWS - 1) * GRID_ROW_GAP;
    assert.equal(grid._viewport.height, expectedHeight);
    assert.equal(grid._strip.height, expectedHeight);
    assert.equal(grid._pages[0].height, expectedHeight);
    assert.equal(GRID_ROW_GAP, 12);
    for (let index = 0; index < grid._buttons.length; index++) {
        const button = grid._buttons[index];
        const row = Math.floor(index / GRID_COLUMNS);
        assert.equal(button.x, index % GRID_COLUMNS * GRID_CELL_WIDTH);
        assert.equal(button.y, row * (GRID_CELL_HEIGHT + GRID_ROW_GAP));
        assert.ok(button.y + button.height <= grid._viewport.height);
        assert.equal(button.label_actor.height, constants.APP_LABEL_HEIGHT);
        if (row < GRID_ROWS - 1) {
            const below = grid._buttons[index + GRID_COLUMNS];
            assert.equal(below.y - (button.y + button.height), GRID_ROW_GAP);
        }
    }
    const contentHeight = constants.APP_ICON_SIZE + constants.APP_LABEL_GAP + constants.APP_LABEL_HEIGHT;
    assert.ok(contentHeight <= GRID_CELL_HEIGHT -
        2 * (constants.APP_CELL_PADDING + constants.BORDER_WIDTH));
    launcher.destroy();
    assertClean(state);
});

test('opening focuses the entry, Down selects the first icon, and reopening restores entry focus', async () => {
    const harness = await openLauncher();
    const {launcher, grid, state, Clutter} = harness;
    assert.equal(state.focus, launcher._entry.clutter_text);
    assert.equal(press(harness, Clutter.KEY_Down), Clutter.EVENT_STOP);
    assert.equal(state.focus, grid._buttons[0]);
    grid._buttons[8].grab_key_focus();
    launcher.close();
    assertNoModal(state);
    launcher.open();
    assert.equal(state.focus, launcher._entry.clutter_text);
    assert.equal(press(harness, Clutter.KEY_Down), Clutter.EVENT_STOP);
    assert.equal(state.focus, grid._buttons[0]);
    launcher.destroy();
    assertClean(state);
});

test('57 apps occupy three horizontal pages; dots activate pages and off-page cells cannot take input', async () => {
    const harness = await openLauncher();
    const {grid, launcher, state} = harness;
    assert.deepEqual(Array.from(grid._pages, page => page.children.length), [28, 28, 1]);
    assert.equal(grid._dots.length, 3);
    assert.equal(grid._dotBox.visible, true);
    assert.ok(grid._dots[0].pseudoClasses.has('active'));
    assert.ok(grid._buttons.slice(0, 28).every(button => button.can_focus && button.reactive));
    assert.ok(grid._buttons.slice(28).every(button => !button.can_focus && !button.reactive));
    grid._dots[2].emit('clicked', 1);
    assert.equal(grid._page, 2);
    assert.ok(grid._dots[2].pseudoClasses.has('active'));
    assert.equal(grid._buttons[56].can_focus, true);
    assert.equal(grid._buttons[0].reactive, false);
    grid.showPage(100);
    assert.equal(grid._page, 2);
    grid.showPage(-1);
    assert.equal(grid._page, 0);
    assert.ok(state.easings.every(({properties}) => properties.duration <= 150));
    launcher.destroy();
    assertClean(state);
});

for (const appCount of [0, 1, 28]) {
    test(`${appCount} apps hide page dots and tolerate paging`, async () => {
        const {launcher, grid, state, Clutter, event} = await openLauncher(appCount);
        assert.equal(grid._dotBox.visible, false);
        assert.equal(grid._buttons.length, appCount);
        grid.showPage(10, true);
        grid.handleKey(event(Clutter.EventType.KEY_PRESS, {symbol: Clutter.KEY_Right}), true);
        assert.equal(grid._page, 0);
        launcher.destroy();
        assertClean(state);
    });
}

test('an installed-app change rebuilds an open grid and preserves the focused app by ID', async () => {
    const {launcher, grid, state, makeApp} = await openLauncher();
    grid.showPage(1);
    grid._buttons[30].grab_key_focus();
    const focusedId = grid._apps[30].get_id();
    const oldButtons = [...grid._buttons];
    state.apps.push(makeApp(100, {id: 'new.desktop', name: 'A newly added app'}));
    state.appSystem.emit('installed-changed');
    assert.equal(grid._buttons.length, 58);
    assert.equal(state.installedReads, 2);
    assert.equal(grid._apps[grid._buttons.indexOf(state.focus)].get_id(), focusedId);
    assert.ok(oldButtons.every(button => button.destroyed && button.signals.size === 0));
    const removedIndex = grid._buttons.indexOf(state.focus);
    state.apps = state.apps.filter(app => app.get_id() !== focusedId);
    state.appSystem.emit('installed-changed');
    assert.equal(grid._buttons.length, 57);
    assert.equal(state.focus, grid._buttons[removedIndex]);
    launcher.destroy();
    assertClean(state);
});

test('changes while closed invalidate the model without rebuilding until the next open', async () => {
    const {launcher, grid, state, makeApp} = await openLauncher();
    launcher.close();
    const iconCount = state.iconsCreated;
    const oldButtons = [...grid._buttons];
    state.apps.push(makeApp(100));
    state.appSystem.emit('installed-changed');
    assert.equal(state.installedReads, 1);
    assert.equal(state.iconsCreated, iconCount);
    assert.deepEqual(Array.from(grid._buttons), oldButtons);
    launcher.open();
    assert.equal(state.installedReads, 2);
    assert.equal(grid._buttons.length, 58);
    launcher.destroy();
    assertClean(state);
});

test('removing every app restores entry focus and removes all page dots', async () => {
    const {launcher, grid, state} = await openLauncher();
    grid._buttons[0].grab_key_focus();
    state.apps = [];
    state.appSystem.emit('installed-changed');
    assert.equal(grid._buttons.length, 0);
    assert.equal(grid._dots.length, 0);
    assert.equal(grid._dotBox.visible, false);
    assert.equal(state.focus, launcher._entry.clutter_text);
    launcher.destroy();
    assertClean(state);
});

test('parental-control filter changes refresh apps using stock visibility and locale order', async () => {
    const harness = await loadHarbor();
    const {state, makeApp} = harness;
    state.apps = [
        makeApp(0, {id: 'z.desktop', name: 'Zulu'}),
        makeApp(1, {id: 'a.desktop', name: 'Äpp'}),
        makeApp(2, {id: 'hidden.desktop', name: 'Hidden', visible: false}),
        makeApp(3, {id: 'invalid.desktop', name: 'Invalid', invalidId: true}),
        makeApp(4, {id: 'missing.desktop', name: 'Missing'}),
    ];
    const lookup = state.appSystem.lookup_app;
    state.appSystem.lookup_app = id => id === 'missing.desktop' ? null : lookup(id);
    const {AppModel} = await harness.getModule('model/appModel.js');
    const model = new AppModel();
    let changes = 0;
    model.enable(() => changes++);
    const first = model.getApps();
    assert.deepEqual(Array.from(first, app => app.get_id()), ['a.desktop', 'z.desktop']);
    assert.equal(model.getApps(), first);
    assert.equal(state.installedReads, 1);
    state.apps = [makeApp(6, {name: 'Only visible app'})];
    state.parentalControlsManager.emit('app-filter-changed');
    assert.equal(changes, 1);
    assert.equal(model.getApps().length, 1);
    assert.equal(state.installedReads, 2);
    model.destroy();
    model.destroy();
    assertClean(state);
});

test('arrow keys enter the grid, move through cells and flip pages at row edges', async () => {
    const harness = await openLauncher();
    const {grid, state, Clutter, launcher} = harness;
    assert.equal(press(harness, Clutter.KEY_Down), Clutter.EVENT_STOP);
    assert.equal(state.focus, grid._buttons[0]);
    for (let i = 0; i < 7; i++)
        press(harness, Clutter.KEY_Right);
    assert.equal(grid._page, 1);
    assert.equal(state.focus, grid._buttons[28]);
    press(harness, Clutter.KEY_Left);
    assert.equal(grid._page, 0);
    assert.equal(state.focus, grid._buttons[6]);
    press(harness, Clutter.KEY_Down);
    assert.equal(state.focus, grid._buttons[13]);
    press(harness, Clutter.KEY_Up);
    assert.equal(state.focus, grid._buttons[6]);
    press(harness, Clutter.KEY_Up);
    assert.equal(state.focus, launcher._entry.clutter_text);
    press(harness, Clutter.KEY_Right);
    assert.equal(grid._page, 1);
    launcher._entry.set_text('editable');
    assert.equal(press(harness, Clutter.KEY_Left), Clutter.EVENT_PROPAGATE);
    assert.equal(grid._page, 1);
    launcher.destroy();
    assertClean(state);
});

test('wheel paging debounces with monotonic time, supports smooth deltas, and ignores hidden grids', async () => {
    const harness = await openLauncher();
    const {grid, launcher, state, Clutter, event} = harness;
    const constants = await harness.getModule('constants.js');
    const scroll = properties => grid._viewport.emit('scroll-event', event(0, properties));
    state.monotonicTime = 0;
    scroll({direction: Clutter.ScrollDirection.DOWN});
    assert.equal(grid._page, 1);
    scroll({direction: Clutter.ScrollDirection.DOWN});
    assert.equal(grid._page, 1);
    state.monotonicTime += constants.SCROLL_DEBOUNCE_MS * 1000;
    scroll({direction: Clutter.ScrollDirection.DOWN});
    assert.equal(grid._page, 2);
    state.monotonicTime += constants.SCROLL_DEBOUNCE_MS * 1000;
    scroll({direction: Clutter.ScrollDirection.SMOOTH, delta: [-2, 0.1]});
    assert.equal(grid._page, 1);
    launcher.close();
    scroll({direction: Clutter.ScrollDirection.UP});
    assert.equal(grid._page, 1);
    launcher.destroy();
    assertClean(state);
});

test('Enter activates the focused app once and releases the modal grab', async () => {
    const harness = await openLauncher();
    const {grid, launcher, state, Clutter} = harness;
    grid._buttons[4].grab_key_focus();
    const id = grid._apps[4].get_id();
    assert.equal(press(harness, Clutter.KEY_Return), Clutter.EVENT_STOP);
    assert.deepEqual(state.activations, [id]);
    assertNoModal(state);
    launcher.destroy();
    assertClean(state);
});

for (const properties of [
    {running: false, modifiers: 4, button: 1, newWindow: false},
    {running: true, modifiers: 0, button: 1, newWindow: false},
    {running: true, modifiers: 4, button: 1, newWindow: true},
    {running: true, modifiers: 0, button: 2, newWindow: true},
    {running: true, modifiers: 4, button: 2, canOpenNewWindow: false, newWindow: false},
]) {
    test(`app clicks match stock activation ${JSON.stringify(properties)}`, async () => {
        const harness = await loadHarbor();
        const {state, Clutter, makeApp} = harness;
        state.apps = [makeApp(0, properties)];
        const launcher = harness.createLauncher();
        launcher.open();
        state.currentEvent = harness.event(Clutter.EventType.BUTTON_PRESS, properties);
        launcher._grid._buttons[0].emit('clicked', properties.button);
        assert.equal(state.windowOpens.length, properties.newWindow ? 1 : 0);
        assert.equal(state.activations.length, properties.newWindow ? 0 : 1);
        if (properties.newWindow)
            assert.equal(state.windowOpens[0].workspace, -1);
        assertNoModal(state);
        launcher.destroy();
        assertClean(state);
    });
}

for (const failAt of ['installed', 'filter', 'icon', 'ease']) {
    test(`first-open ${failAt} error releases any modal and destroys partial resources`, async () => {
        const harness = await loadHarbor({appCount: 30});
        const launcher = harness.createLauncher();
        harness.state.failAt = failAt;
        assert.doesNotThrow(() => launcher.open());
        assert.ok(harness.state.logs.some(message => message.startsWith('[Harbor]')));
        assertClean(harness.state);
    });
}

for (const failAt of ['installed', 'icon']) {
    test(`open installed-change ${failAt} error releases the modal and removes signals`, async () => {
        const {state, launcher} = await openLauncher();
        state.failAt = failAt;
        assert.doesNotThrow(() => state.appSystem.emit('installed-changed'));
        assertClean(state);
        launcher.destroy();
        assertClean(state);
    });
}

test('an app activation exception closes safely and removes all resources', async () => {
    const {state, launcher, grid} = await openLauncher();
    state.failAt = 'activate';
    assert.doesNotThrow(() => grid._buttons[0].emit('clicked', 1));
    assertClean(state);
    launcher.destroy();
    assertClean(state);
});

test('a grid callback exception reaches launcher cleanup and releases the modal', async () => {
    const {state, launcher, grid} = await openLauncher();
    grid._buttons[0].grab_key_focus();
    state.failAt = 'iconFocus';
    assert.doesNotThrow(() => grid._dots[1].emit('clicked', 1));
    assertClean(state);
    launcher.destroy();
    assertClean(state);
});

for (const failAt of ['appSignal', 'filterSignal']) {
    test(`partial model setup ${failAt} is cleaned on enable failure`, async () => {
        const harness = await loadHarbor({failAt});
        assert.throws(() => harness.extension.enable(), new RegExp(`Injected ${failAt}`));
        assertClean(harness.state);
    });
}

test('closing releases input immediately during the fade and disable cancels every animation', async () => {
    const {state, launcher, grid, root} = await openLauncher(57, {deferAnimations: true});
    grid.showPage(1);
    assert.ok(state.actors.some(actor => actor.transitions.size > 0));
    launcher.close();
    assertNoModal(state);
    assert.equal(root().visible, true, 'Close fade has not finished yet');
    assert.equal(grid._strip.transitions.size, 0, 'Page animation must stop on close');
    launcher.destroy();
    assertClean(state);
});


test('a focused dot removed during a list refresh restores entry focus', async () => {
    const {launcher, grid, state} = await openLauncher();
    grid._dots[2].grab_key_focus();
    state.apps = state.apps.slice(0, 10);
    state.appSystem.emit('installed-changed');
    assert.equal(grid._dotBox.visible, false);
    assert.equal(state.focus, launcher._entry.clutter_text);
    launcher.destroy();
    assertClean(state);
});

test('paging preserves a focused cell position and clamps it on a partial final page', async () => {
    const {launcher, grid, state, Clutter, event} = await openLauncher();
    grid._buttons[20].grab_key_focus();
    grid._dots[1].emit('clicked', 1);
    assert.equal(state.focus, grid._buttons[48]);
    grid._dots[2].emit('clicked', 1);
    assert.equal(state.focus, grid._buttons[56]);
    grid.handleKey(event(Clutter.EventType.KEY_PRESS, {symbol: Clutter.KEY_Right}));
    assert.equal(grid._page, 2);
    assert.equal(state.focus, grid._buttons[56]);
    launcher.destroy();
    assertClean(state);
});

test('reopening during a close fade cancels the old animation and owns one new modal', async () => {
    const {launcher, state} = await openLauncher(30, {deferAnimations: true});
    launcher.close();
    const window = launcher._window;
    assertNoModal(state);
    assert.equal(window.transitions.size, 1);
    launcher.open();
    assert.equal(state.modalStack.length, 1);
    assert.equal(window.transitions.size, 1);
    assert.ok([...window.transitions].every(animation => !animation.onComplete));
    launcher.destroy();
    assertClean(state);
});
