import assert from 'node:assert/strict';
import test from 'node:test';

import {assertClean, assertNoModal, loadHarbor} from './harbor-harness.mjs';

// These masks match screenshot.js in the owner's GNOME 50 build. The test
// exercises shortcut eligibility and nested modal ownership, not rendering.
function assertScreenshotShortcutAllowed({state, ActionMode}) {
    const screenshotModes = ActionMode.ALL & ~ActionMode.LOGIN_SCREEN;
    const recordingModes = screenshotModes &
        ~(ActionMode.LOCK_SCREEN | ActionMode.UNLOCK_SCREEN);
    assert.notEqual(state.actionMode & screenshotModes, 0,
        'The screenshot UI shortcut is filtered out');
    assert.notEqual(state.actionMode & recordingModes, 0,
        'The screen-recording UI shortcut is filtered out');
}

function openScreenshot(harness) {
    assertScreenshotShortcutAllowed(harness);
    const actor = harness.createActor({name: 'screenshot-ui'});
    const grab = harness.Main.pushModal(actor, {
        actionMode: harness.ActionMode.POPUP,
    });
    return {
        actor,
        close() {
            harness.Main.popModal(grab);
            actor.destroy();
        },
    };
}

async function openLauncher() {
    const harness = await loadHarbor({appCount: 57});
    const launcher = harness.createLauncher();
    launcher.open();
    return {...harness, launcher, grid: launcher._grid};
}

test('Harbor permits screenshot shortcuts while retaining modal input and its local toggle', async () => {
    const harness = await loadHarbor();
    const {state, extension, ActionMode} = harness;
    extension.enable();
    const binding = [...state.bindings.values()][0];
    binding.callback();
    assertScreenshotShortcutAllowed(harness);
    assert.equal(state.actionMode, ActionMode.SYSTEM_MODAL);
    assert.equal(state.stage.get_grab_actor(), harness.root());
    assert.equal(binding.modes & state.actionMode, 0,
        'The development shortcut remains restricted to NORMAL globally');
    harness.root().emit('captured-event', harness.event(
        harness.Clutter.EventType.KEY_PRESS, {keycode: 42}));
    assertNoModal(state);
    assert.equal(state.actionMode, ActionMode.NORMAL);
    extension.disable();
    assertClean(state);
});

test('the previous default NONE mode fails the same screenshot eligibility regression', async () => {
    const harness = await loadHarbor({
        transformSource(identifier, source) {
            if (!identifier.endsWith('/launcher/launcher.js'))
                return source;
            const oldSource = source.replace(
                /Main\.pushModal\(this\._root, \{\s*actionMode: Shell\.ActionMode\.SYSTEM_MODAL,\s*\}\)/,
                'Main.pushModal(this._root)');
            assert.notEqual(oldSource, source, 'The old-mode mutation must be applied');
            return oldSource;
        },
    });
    const launcher = harness.createLauncher();
    launcher.open();
    assert.equal(harness.state.actionMode, harness.ActionMode.NONE);
    assert.throws(() => assertScreenshotShortcutAllowed(harness),
        /The screenshot UI shortcut is filtered out/);
    launcher.destroy();
    assertClean(harness.state);
});

test('closing the screenshot modal restores Harbor entry focus and mode', async () => {
    const harness = await openLauncher();
    const {launcher, state, ActionMode} = harness;
    const focus = state.focus;
    const screenshot = openScreenshot(harness);
    assert.equal(state.modalStack.length, 2);
    assert.equal(state.focus, screenshot.actor);
    assert.equal(state.actionMode, ActionMode.POPUP);
    screenshot.close();
    assert.equal(state.modalStack.length, 1);
    assert.equal(state.focus, focus);
    assert.equal(state.actionMode, ActionMode.SYSTEM_MODAL);
    assert.equal(state.idles.size, 0, 'Unchanged apps need no deferred work');
    launcher.destroy();
    assertClean(state);
});

test('app changes during screenshots defer rebuilding until after screenshot pop restores focus', async () => {
    const harness = await openLauncher();
    const {launcher, grid, state, makeApp} = harness;
    const oldButton = grid._buttons[30];
    grid.showPage(1);
    oldButton.grab_key_focus();
    const focusedId = grid._apps[30].get_id();
    const screenshot = openScreenshot(harness);
    state.apps.push(makeApp(100, {id: 'new.desktop', name: 'A new app'}));
    state.appSystem.emit('installed-changed');
    state.appSystem.emit('installed-changed');
    assert.equal(state.focus, screenshot.actor);
    assert.equal(state.installedReads, 1);
    assert.equal(oldButton.destroyed, false,
        'The screenshot modal still remembers this focus actor');
    assert.equal(state.idles.size, 0);
    screenshot.close();
    assert.equal(state.focus, oldButton);
    assert.equal(state.modalStack.length, 1, 'Screenshot pop must finish before rebuilding');
    assert.equal(state.installedReads, 1);
    assert.equal(state.idles.size, 1, 'Multiple changes queue one refresh');
    harness.flushIdles();
    assert.equal(state.installedReads, 2);
    assert.equal(grid._buttons.length, 58);
    assert.equal(oldButton.destroyed, true);
    assert.equal(grid._apps[grid._buttons.indexOf(state.focus)].get_id(), focusedId);
    assert.equal(state.idles.size, 0);
    launcher.destroy();
    assertClean(state);
});

test('disabling Harbor beneath a screenshot preserves its grab, focus and eventual restoration', async () => {
    const harness = await loadHarbor({appCount: 30});
    const {state, extension, ActionMode} = harness;
    extension.enable();
    [...state.bindings.values()][0].callback();
    const root = harness.root();
    const screenshot = openScreenshot(harness);
    extension.disable();
    assert.equal(root.destroyed, true);
    assert.equal(state.modalStack.length, 1);
    assert.equal(state.stage.get_grab_actor(), screenshot.actor);
    assert.equal(state.focus, screenshot.actor);
    assert.equal(state.actionMode, ActionMode.POPUP);
    assert.equal(state.bindings.size, 0);
    assert.equal(state.stage.signals.size, 0);
    assert.equal(state.idles.size, 0);
    screenshot.close();
    assert.equal(state.actionMode, ActionMode.NORMAL);
    assertClean(state);
});

for (const action of ['close', 'destroy']) {
    test(`${action} cancels a queued refresh after screenshot dismissal`, async () => {
        const harness = await openLauncher();
        const {state, launcher, makeApp} = harness;
        const screenshot = openScreenshot(harness);
        state.apps.push(makeApp(100));
        state.appSystem.emit('installed-changed');
        screenshot.close();
        assert.equal(state.idles.size, 1);
        launcher[action]();
        assert.equal(state.idles.size, 0);
        harness.flushIdles();
        assert.equal(state.installedReads, 1);
        launcher.destroy();
        assertClean(state);
    });
}

test('a deferred rebuild failure cleans Harbor after the screenshot modal has finished popping', async () => {
    const harness = await openLauncher();
    const {state, launcher, makeApp} = harness;
    const screenshot = openScreenshot(harness);
    state.apps.push(makeApp(100));
    state.appSystem.emit('installed-changed');
    state.failAt = 'installed';
    screenshot.close();
    assert.equal(state.modalStack.length, 1);
    assert.doesNotThrow(() => harness.flushIdles());
    assert.equal(state.pops.length, 2, 'Each modal must be popped exactly once');
    assert.ok(state.logs.some(message => message.includes('Injected installed failure')));
    assertClean(state);
    launcher.destroy();
    assertClean(state);
});
