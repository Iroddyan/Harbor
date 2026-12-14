import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// These tests run Harbor's real modules with small GNOME substitutes. In
// particular, the modal substitute retains Main's actor-destroy guard, including
// when pushModal has acquired a grab but throws before returning it.
export async function loadHarbor(options = {}) {
    const state = {
        actors: [],
        bindings: new Map(),
        bindingAdds: 0,
        bindingRemoves: [],
        modalStack: [],
        pushes: [],
        pops: [],
        logs: [],
        settingsReads: 0,
        focus: null,
        currentEvent: null,
        failAt: options.failAt,
        installedReads: 0,
        appLookups: 0,
        iconsCreated: 0,
        activations: [],
        windowOpens: [],
        monotonicTime: 1_000_000,
        easings: [],
        focusGroups: new Set(),
        actionMode: 1,
        idles: new Map(),
        nextSource: 1,
    };
    function failAt(point) {
        if (state.failAt === point) {
            state.failAt = null;
            throw new Error(`Injected ${point} failure`);
        }
    }

    class Actor {
        constructor(properties = {}) {
            this.children = [];
            this.signals = new Map();
            this.nextSignal = 1;
            this.destroyed = false;
            this.visible = true;
            this.styleClasses = new Set();
            this.pseudoClasses = new Set();
            this.transitions = new Set();
            Object.assign(this, properties);
            if (properties.child)
                this.add_child(properties.child);
            state.actors.push(this);
        }

        add_child(child) {
            this.children.push(child);
            child.parent = this;
        }

        add_constraint() {}

        get mapped() {
            return this.visible && !this.destroyed && (!this.parent || this.parent.mapped !== false);
        }

        get_children() {
            return [...this.children];
        }

        get_parent() {
            return this.parent ?? null;
        }

        set_child(child) {
            this.children.forEach(current => { current.parent = null; });
            this.children = [];
            if (child)
                this.add_child(child);
        }

        remove_child(child) {
            this.children.splice(this.children.indexOf(child), 1);
            child.parent = null;
        }

        remove_all_children() {
            for (const child of [...this.children])
                this.remove_child(child);
        }

        destroy_all_children() {
            for (const child of [...this.children])
                child.destroy();
        }

        set_position(x, y) {
            this.x = x;
            this.y = y;
        }

        set_size(width, height) {
            this.width = width;
            this.height = height;
        }

        grab_key_focus() {
            failAt('iconFocus');
            stage.set_key_focus(this);
        }

        add_style_class_name(name) {
            this.styleClasses.add(name);
        }

        remove_style_class_name(name) {
            this.styleClasses.delete(name);
        }

        add_style_pseudo_class(name) {
            this.pseudoClasses.add(name);
        }

        remove_style_pseudo_class(name) {
            this.pseudoClasses.delete(name);
        }

        set_pivot_point(x, y) {
            this.pivot = [x, y];
        }

        ease(properties) {
            failAt('ease');
            state.easings.push({actor: this, properties});
            this.transitions.add(properties);
            if (!options.deferAnimations) {
                this.transitions.delete(properties);
                const {onComplete, onStopped, ...values} = properties;
                Object.assign(this, values);
                onComplete?.();
                onStopped?.(true);
            }
        }

        remove_all_transitions() {
            this.transitions.clear();
        }

        get_transition() {
            return this.transitions.size ? {} : null;
        }

        connect(name, callback) {
            const id = this.nextSignal++;
            this.signals.set(id, {name, callback});
            return id;
        }

        disconnect(id) {
            assert.ok(this.signals.delete(id), `Unknown signal ${id}`);
        }

        emit(name, ...args) {
            let result;
            for (const [id, signal] of [...this.signals]) {
                if (this.signals.has(id) && signal.name === name)
                    result = signal.callback(this, ...args);
            }
            return result;
        }

        contains(actor) {
            return actor === this || this.children.some(child => child.contains(actor));
        }

        show() {
            this.visible = true;
        }

        hide() {
            this.visible = false;
        }

        destroy() {
            if (this.destroyed)
                return;
            if (this.contains(state.focus))
                stage.set_key_focus(null);
            this.destroyed = true;
            this.emit('destroy');
            for (const child of [...this.children])
                child.destroy();
            this.children = [];
            this.signals.clear();
            this.transitions.clear();
            if (this.parent) {
                this.parent.children.splice(this.parent.children.indexOf(this), 1);
                this.parent = null;
            }
        }
    }

    class Label extends Actor {
        constructor(properties) {
            super(properties);
            this.clutter_text = {set: values => Object.assign(this, values)};
        }
    }

    class Entry extends Actor {
        constructor(properties) {
            failAt('entry');
            super(properties);
            this.clutter_text = new Actor();
            this.clutter_text.grab_key_focus = () => {
                failAt('focus');
                stage.set_key_focus(this.clutter_text);
            };
            this.add_child(this.clutter_text);
        }

        contains(actor) {
            return actor === this.clutter_text || super.contains(actor);
        }

        get_text() {
            return this.text ?? '';
        }

        set_text(value) {
            this.text = value;
        }
    }

    const Clutter = {
        BinLayout: class {},
        FixedLayout: class {},
        BindConstraint: class {},
        BindCoordinate: {ALL: 0},
        Orientation: {VERTICAL: 1, HORIZONTAL: 2},
        ActorAlign: {CENTER: 1, START: 2, END: 3, FILL: 4},
        AnimationMode: {EASE_OUT_QUAD: 1},
        ScrollDirection: {UP: 0, DOWN: 1, LEFT: 2, RIGHT: 3, SMOOTH: 4},
        ModifierType: {CONTROL_MASK: 4},
        BUTTON_PRIMARY: 1,
        BUTTON_MIDDLE: 2,
        EventType: {KEY_PRESS: 1, KEY_RELEASE: 2, BUTTON_PRESS: 3, TOUCH_BEGIN: 4},
        KEY_Escape: 0xff1b,
        KEY_Left: 0xff51,
        KEY_Up: 0xff52,
        KEY_Right: 0xff53,
        KEY_Down: 0xff54,
        KEY_Return: 0xff0d,
        KEY_KP_Enter: 0xff8d,
        KEY_space: 0x20,
        KEY_Tab: 0xff09,
        KEY_ISO_Left_Tab: 0xfe20,
        EVENT_STOP: 1,
        EVENT_PROPAGATE: 0,
        get_current_event: () => state.currentEvent,
    };
    const Meta = {
        KeyBindingFlags: {IGNORE_AUTOREPEAT: 1},
        KeyBindingAction: {NONE: 0},
    };
    // Values verified against the installed Shell typelib. NONE is deliberately
    // zero: Main's default modal mode rejects every global shortcut.
    const ActionMode = {
        NONE: 0, NORMAL: 1, LOCK_SCREEN: 4, UNLOCK_SCREEN: 8,
        LOGIN_SCREEN: 16, SYSTEM_MODAL: 32, POPUP: 128, ALL: -1,
    };
    const stage = {
        ...signalSource('focusSignal'),
        get_event_actor: event => event.target,
        get_key_focus: () => state.focus,
        get key_focus() { return state.focus; },
        get_grab_actor: () => [...state.modalStack].reverse()
            .find(record => !record.grab.dismissed)?.actor ?? null,
        set_key_focus(actor) {
            if (state.focus === actor)
                return;
            state.focus = actor;
            this.emit('notify::key-focus');
        },
    };
    state.stage = stage;
    const modalDialogGroup = {
        children: [],
        add_child(actor) {
            failAt('parent');
            this.children.push(actor);
            actor.parent = this;
        },
    };

    const Main = {
        layoutManager: {modalDialogGroup},
        keyboard: {
            maybeHandleEvent() {
                failAt('event');
                return false;
            },
        },
        pushModal(actor, {actionMode = ActionMode.NONE} = {}) {
            const grab = {
                dismissed: false,
                dismiss() {
                    assert.equal(this.dismissed, false, 'A grab was dismissed twice');
                    this.dismissed = true;
                },
            };
            // GNOME 50 Main.pushModal connects this before it returns a grab.
            const destroyId = actor.connect('destroy', () => {
                if (state.modalStack.some(record => record.grab === grab))
                    Main.popModal(grab);
            });
            const previousFocus = state.focus;
            const previousFocusDestroyId = previousFocus?.connect('destroy', () => {
                const record = state.modalStack.find(item => item.previousFocus === previousFocus);
                if (record)
                    record.previousFocus = null;
            });
            state.modalStack.push({
                actor, grab, destroyId, previousFocus, previousFocusDestroyId,
                actionMode: state.actionMode,
            });
            state.pushes.push(grab);
            state.actionMode = actionMode;
            stage.set_key_focus(actor);
            failAt('pushAfterAcquire');
            return grab;
        },
        popModal(grab) {
            failAt('pop');
            const index = state.modalStack.findIndex(record => record.grab === grab);
            assert.notEqual(index, -1, 'popModal must receive the exact returned grab');
            const record = state.modalStack[index];
            record.actor.disconnect(record.destroyId);
            record.grab.dismiss();
            // Main restores focus before removing the top record. Focus
            // callbacks must defer any operation that can mutate this stack.
            if (index === state.modalStack.length - 1) {
                record.previousFocus?.disconnect(record.previousFocusDestroyId);
                state.actionMode = record.actionMode;
                stage.set_key_focus(record.previousFocus);
            } else {
                const top = state.modalStack.at(-1);
                top.previousFocus?.disconnect(top.previousFocusDestroyId);
                for (let i = state.modalStack.length - 1; i > index; i--) {
                    const previous = state.modalStack[i - 1];
                    Object.assign(state.modalStack[i], {
                        previousFocus: previous.previousFocus,
                        previousFocusDestroyId: previous.previousFocusDestroyId,
                        actionMode: previous.actionMode,
                    });
                }
            }
            state.modalStack.splice(index, 1);
            if (state.modalStack.length === 0)
                state.actionMode = ActionMode.NORMAL;
            state.pops.push(grab);
        },
        wm: {
            addKeybinding(name, settings, flags, modes, callback) {
                state.bindingAdds++;
                failAt('binding');
                if (options.bindingUnavailable)
                    return Meta.KeyBindingAction.NONE;
                state.bindings.set(name, {settings, flags, modes, callback});
                return 42;
            },
            removeKeybinding(name) {
                assert.ok(state.bindings.delete(name), 'Only an owned binding may be removed');
                state.bindingRemoves.push(name);
            },
        },
    };
    class Extension {
        getSettings() {
            state.settingsReads++;
            failAt('settings');
            return {};
        }
    }
    function signalSource(failurePoint) {
        return {
            signals: new Map(),
            nextSignal: 1,
            connect(name, callback) {
                failAt(failurePoint ?? (name === 'installed-changed' ? 'appSignal' : 'filterSignal'));
                const id = this.nextSignal++;
                this.signals.set(id, {name, callback});
                return id;
            },
            disconnect(id) {
                assert.ok(this.signals.delete(id), `Unknown model signal ${id}`);
            },
            emit(name) {
                for (const signal of [...this.signals.values()]) {
                    if (signal.name === name)
                        signal.callback(this);
                }
            },
        };
    }
    function makeApp(index, properties = {}) {
        const id = properties.id ?? `app-${index}.desktop`;
        const name = properties.name ?? `App ${String(index).padStart(3, '0')}`;
        const info = {
            get_id() {
                if (properties.invalidId)
                    throw new Error('Invalid app ID');
                return id;
            },
            should_show: () => properties.visible ?? true,
            get_string: () => null,
            get_icon: () => null,
        };
        return {
            state: properties.running ? 1 : 0,
            get_id: () => id,
            get_name: () => name,
            get_app_info: () => info,
            can_open_new_window: () => properties.canOpenNewWindow ?? true,
            create_icon_texture(size) {
                failAt('icon');
                state.iconsCreated++;
                return new Actor({icon_size: size});
            },
            activate() {
                failAt('activate');
                state.activations.push(id);
            },
            open_new_window(workspace) {
                failAt('activate');
                state.windowOpens.push({id, workspace});
            },
            ...properties,
        };
    }
    state.apps = options.apps ?? Array.from({length: options.appCount ?? 0}, (_, i) => makeApp(i));
    const appSystem = {
        ...signalSource(),
        get_installed() {
            failAt('installed');
            state.installedReads++;
            return state.apps.map(app => app.get_app_info());
        },
        lookup_app(id) {
            state.appLookups++;
            return state.apps.find(app => app.get_id() === id) ?? null;
        },
    };
    const parentalControlsManager = {
        ...signalSource(),
        shouldShowApp(info) {
            failAt('filter');
            return info.should_show();
        },
    };
    state.appSystem = appSystem;
    state.parentalControlsManager = parentalControlsManager;
    const synthetic = new Map(Object.entries({
        'gi://Clutter': {default: Clutter},
        'gi://Cogl': {default: {}},
        'gi://GdkPixbuf': {default: {}},
        'gi://Gio': {default: {FileIcon: class {}}},
        'gi://St': {default: {Widget: Actor, BoxLayout: Actor, Bin: Actor, Button: Actor, Label, Icon: Actor, Entry, ButtonMask: {ONE: 1, TWO: 2}}},
        'gi://GLib': {
            default: {
                build_filenamev: parts => parts.join('/'),
                get_home_dir: () => '/home/test-owner',
                file_test: (filename, flag) => {
                    assert.equal(filename, '/home/test-owner/.config/harbor/SAFE_MODE');
                    assert.equal(flag, 1);
                    return options.safeMode ?? false;
                },
                FileTest: {EXISTS: 1},
                get_monotonic_time: () => state.monotonicTime,
                PRIORITY_DEFAULT_IDLE: 200,
                SOURCE_REMOVE: false,
                idle_add(priority, callback) {
                    assert.equal(priority, 200);
                    const id = state.nextSource++;
                    state.idles.set(id, callback);
                    return id;
                },
                source_remove(id) {
                    assert.ok(state.idles.delete(id), `Unknown source ${id}`);
                },
            },
        },
        'gi://Meta': {default: Meta},
        'gi://Pango': {default: {
            EllipsizeMode: {END: 1},
            Alignment: {CENTER: 1},
            WrapMode: {WORD_CHAR: 1},
        }},
        'gi://Shell': {default: {
            ActionMode,
            AppState: {STOPPED: 0, RUNNING: 1},
            AppSystem: {get_default: () => appSystem},
        }},
        'resource:///org/gnome/shell/misc/parentalControlsManager.js': {
            getDefault: () => parentalControlsManager,
        },
        'resource:///org/gnome/shell/ui/main.js': Main,
        'resource:///org/gnome/shell/extensions/extension.js': {Extension},
    }));
    const context = vm.createContext({
        global: {
            stage,
            focus_manager: {
                add_group(actor) { state.focusGroups.add(actor); },
                remove_group(actor) { assert.ok(state.focusGroups.delete(actor)); },
                navigate_from_event() { return false; },
            },
            display: {get_keybinding_action: keycode => keycode === 42 ? 42 : 0},
        },
        console: {log: message => state.logs.push(message)},
    });
    const modules = new Map();
    async function moduleFor(identifier) {
        if (modules.has(identifier))
            return modules.get(identifier);
        let module;
        if (synthetic.has(identifier)) {
            const exports = synthetic.get(identifier);
            module = new vm.SyntheticModule(Object.keys(exports), function () {
                for (const [name, value] of Object.entries(exports))
                    this.setExport(name, value);
            }, {context, identifier});
        } else {
            let source = await readFile(identifier, 'utf8');
            if (options.transformSource)
                source = options.transformSource(identifier, source);
            module = new vm.SourceTextModule(source, {
                context,
                identifier,
            });
        }
        modules.set(identifier, module);
        await module.link((specifier, referringModule) => moduleFor(
            synthetic.has(specifier)
                ? specifier
                : path.resolve(path.dirname(referringModule.identifier), specifier)));
        return module;
    }
    const extensionModule = await moduleFor(path.join(projectRoot, 'extension.js'));
    await extensionModule.evaluate();
    const launcherModule = modules.get(path.join(projectRoot, 'launcher', 'launcher.js'));

    return {
        state,
        Clutter,
        Main,
        ActionMode,
        makeApp,
        createActor: properties => new Actor(properties),
        flushIdles() {
            for (const [id, callback] of [...state.idles]) {
                if (state.idles.has(id) && callback() === false)
                    state.idles.delete(id);
            }
        },
        async getModule(relativePath) {
            const module = await moduleFor(path.join(projectRoot, relativePath));
            if (module.status !== 'evaluated')
                await module.evaluate();
            return module.namespace;
        },
        extension: new extensionModule.namespace.default(),
        createLauncher() {
            const launcher = new launcherModule.namespace.Launcher();
            launcher.enable(42);
            return launcher;
        },
        root() {
            return modalDialogGroup.children[0];
        },
        event(type, properties = {}) {
            return {
                type: () => type,
                get_key_symbol: () => properties.symbol ?? 0,
                get_key_code: () => properties.keycode ?? 0,
                get_state: () => properties.modifiers ?? 0,
                get_scroll_direction: () => properties.direction ?? Clutter.ScrollDirection.DOWN,
                get_scroll_delta: () => properties.delta ?? [0, 1],
                get_button: () => properties.button ?? Clutter.BUTTON_PRIMARY,
                ...properties,
            };
        },
    };
}

export function assertNoModal(state) {
    assert.equal(state.modalStack.length, 0, 'A modal grab is still held');
    assert.equal(state.pops.length, state.pushes.length);
    assert.ok(state.pushes.every(grab => grab.dismissed));
    assert.equal(state.focus, null, 'Keyboard focus was not restored');
}

export function assertClean(state) {
    assertNoModal(state);
    assert.equal(state.bindings.size, 0, 'A shortcut registration remains');
    assert.ok(state.actors.every(actor => actor.destroyed), 'An actor was not destroyed');
    assert.ok(state.actors.every(actor => actor.signals.size === 0), 'Signals remain connected');
    assert.ok(state.actors.every(actor => actor.transitions.size === 0), 'An animation remains');
    assert.equal(state.appSystem.signals.size, 0, 'An installed-app signal remains');
    assert.equal(state.parentalControlsManager.signals.size, 0, 'A parental-filter signal remains');
    assert.equal(state.focusGroups.size, 0, 'A focus group remains');
    assert.equal(state.stage.signals.size, 0, 'A stage focus signal remains');
    assert.equal(state.idles.size, 0, 'A deferred refresh source remains');
}
