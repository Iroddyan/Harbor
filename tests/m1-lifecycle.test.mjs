import assert from 'node:assert/strict';
import test from 'node:test';

import {assertClean, assertNoModal, loadHarbor} from './harbor-harness.mjs';

test('opening focuses the entry and repeated toggles reuse the actors and release exact grabs', async () => {
    const harness = await loadHarbor();
    const {state, extension} = harness;
    extension.enable();
    const root = harness.root();
    const entry = root.children[0].children[0];
    let actorCount;
    const binding = [...state.bindings.values()][0];
    for (let i = 0; i < 10; i++) {
        entry.text = 'old text';
        binding.callback();
        assert.equal(root.visible, true);
        assert.equal(state.modalStack.length, 1);
        assert.equal(state.focus, entry.clutter_text);
        assert.equal(entry.text, '');
        actorCount ??= state.actors.length;
        binding.callback();
        assert.equal(root.visible, false);
        assertNoModal(state);
        assert.equal(state.actors.length, actorCount);
    }
    extension.disable();
    assert.equal(state.bindingRemoves.length, 1);
    assertClean(state);
    extension.enable();
    [...state.bindings.values()][0].callback();
    assert.equal(state.modalStack.length, 1);
    extension.disable();
    assertClean(state);
    extension.disable();
    assertClean(state);
});

test('Esc closes the launcher and restores focus', async () => {
    const harness = await loadHarbor();
    const launcher = harness.createLauncher();
    launcher.open();
    assert.equal(harness.root().emit('captured-event', harness.event(
        harness.Clutter.EventType.KEY_PRESS, {symbol: harness.Clutter.KEY_Escape})),
    harness.Clutter.EVENT_STOP);
    assertNoModal(harness.state);
    assert.equal(harness.root().visible, false);
    launcher.destroy();
    assertClean(harness.state);
});

test('the modal shortcut closes on a new press and ignores opening-key autorepeat', async () => {
    const harness = await loadHarbor();
    const launcher = harness.createLauncher();
    const {Clutter} = harness;
    harness.state.currentEvent = harness.event(Clutter.EventType.KEY_PRESS, {keycode: 42});
    launcher.toggle();
    const root = harness.root();
    const shortcut = harness.event(Clutter.EventType.KEY_PRESS, {keycode: 42});
    root.emit('captured-event', shortcut);
    assert.equal(harness.state.modalStack.length, 1);
    root.emit('captured-event', harness.event(Clutter.EventType.KEY_RELEASE, {keycode: 99}));
    root.emit('captured-event', shortcut);
    assert.equal(harness.state.modalStack.length, 1);
    root.emit('captured-event', harness.event(Clutter.EventType.KEY_RELEASE, {keycode: 42}));
    root.emit('captured-event', shortcut);
    assert.equal(root.visible, false);
    assertNoModal(harness.state);
    launcher.destroy();
    assertClean(harness.state);
});

for (const typeName of ['BUTTON_PRESS', 'TOUCH_BEGIN']) {
    test(`${typeName} inside keeps the launcher open; outside closes it`, async () => {
        const harness = await loadHarbor();
        const launcher = harness.createLauncher();
        launcher.open();
        const root = harness.root();
        assert.equal(root.emit('captured-event', harness.event(
            harness.Clutter.EventType[typeName], {target: root.children[0].children[0]})),
        harness.Clutter.EVENT_PROPAGATE);
        assert.equal(harness.state.modalStack.length, 1);
        assert.equal(root.emit('captured-event', harness.event(
            harness.Clutter.EventType[typeName], {target: root})),
        harness.Clutter.EVENT_STOP);
        assertNoModal(harness.state);
        launcher.destroy();
        assertClean(harness.state);
    });
}

test('disable while open removes the binding, actors, signals and modal grab', async () => {
    const harness = await loadHarbor();
    harness.extension.enable();
    [...harness.state.bindings.values()][0].callback();
    assert.equal(harness.state.modalStack.length, 1);
    harness.extension.disable();
    assertClean(harness.state);
});

test('externally destroying the modal actor lets Main release the grab exactly once', async () => {
    const harness = await loadHarbor();
    const launcher = harness.createLauncher();
    launcher.open();
    harness.root().destroy();
    assertClean(harness.state);
    launcher.destroy();
    assertClean(harness.state);
});

for (const failAt of ['entry', 'parent']) {
    test(`setup ${failAt} exception destroys actors and removes the registered binding`, async () => {
        const harness = await loadHarbor({failAt});
        assert.throws(() => harness.extension.enable(), new RegExp(`Injected ${failAt}`));
        assert.equal(harness.state.bindingRemoves.length, 1);
        assertClean(harness.state);
    });
}

for (const failAt of ['pushAfterAcquire', 'focus']) {
    test(`opening ${failAt} exception destroys actors and releases any acquired modal`, async () => {
        const harness = await loadHarbor();
        const launcher = harness.createLauncher();
        harness.state.failAt = failAt;
        assert.doesNotThrow(() => launcher.open());
        assert.ok(harness.state.logs.some(message => message.startsWith('[Harbor]')));
        assertClean(harness.state);
    });
}

test('an event handler exception destroys the launcher and releases the modal', async () => {
    const harness = await loadHarbor();
    const launcher = harness.createLauncher();
    launcher.open();
    harness.state.failAt = 'event';
    assert.equal(harness.root().emit('captured-event', harness.event(
        harness.Clutter.EventType.KEY_PRESS)), harness.Clutter.EVENT_STOP);
    assertClean(harness.state);
});

test('a popModal exception is recovered by Main actor-destroy cleanup', async () => {
    const harness = await loadHarbor();
    harness.extension.enable();
    [...harness.state.bindings.values()][0].callback();
    harness.state.failAt = 'pop';
    assert.throws(() => harness.extension.disable(), /Injected pop/);
    assertClean(harness.state);
});

test('safe mode allocates no actors, settings or shortcut registrations', async () => {
    const harness = await loadHarbor({safeMode: true});
    assert.equal(harness.state.actors.length, 0, 'Module loading must not create actors');
    harness.extension.enable();
    harness.extension.disable();
    assert.equal(harness.state.settingsReads, 0);
    assert.equal(harness.state.bindingAdds, 0);
    assert.equal(harness.state.actors.length, 0);
    assertClean(harness.state);
});

for (const options of [{failAt: 'settings'}, {failAt: 'binding'}, {bindingUnavailable: true}]) {
    test(`enable failure ${JSON.stringify(options)} leaves no runtime resources`, async () => {
        const harness = await loadHarbor(options);
        assert.throws(() => harness.extension.enable());
        harness.extension.disable();
        assertClean(harness.state);
    });
}
