import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    BORDER_WIDTH,
    GRID_VERTICAL_GAP,
    LAUNCHER_ANIMATION_MS,
    LAUNCHER_ANIMATION_OFFSET,
    LAUNCHER_HEIGHT,
    LAUNCHER_PADDING,
    LAUNCHER_RADIUS,
    LAUNCHER_WIDTH,
} from '../constants.js';
import {activateApp, AppModel} from '../model/appModel.js';
import {AppGrid} from './appGrid.js';
import {createSearchEntry} from './searchEntry.js';

export class Launcher {
    enable(toggleAction) {
        this._toggleAction = toggleAction;
        this._grab = null;
        this._openingKeyCode = null;
        this._root = new St.Widget({
            visible: false,
            reactive: true,
            layout_manager: new Clutter.BinLayout(),
        });

        try {
            this._root.add_constraint(new Clutter.BindConstraint({
                source: global.stage,
                coordinate: Clutter.BindCoordinate.ALL,
            }));
            this._window = new St.BoxLayout({
                style_class: 'harbor-launcher',
                style: `padding: ${LAUNCHER_PADDING}px; ` +
                    `border-radius: ${LAUNCHER_RADIUS}px; ` +
                    `border-width: ${BORDER_WIDTH}px; ` +
                    `spacing: ${GRID_VERTICAL_GAP}px;`,
                orientation: Clutter.Orientation.VERTICAL,
                reactive: true,
                width: LAUNCHER_WIDTH,
                height: LAUNCHER_HEIGHT,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            });
            this._root.add_child(this._window);
            global.focus_manager.add_group(this._window);
            this._focusGroup = this._window;
            this._entry = createSearchEntry();
            this._window.add_child(this._entry);
            this._eventId = this._root.connect('captured-event',
                (_actor, event) => this._onCapturedEvent(event));
            this._destroyId = this._root.connect('destroy', () => {
                // Main's own destroy handler releases any remaining modal.
                this._grab = null;
                this._root = null;
                this._window = null;
                this._entry = null;
                this._eventId = 0;
                this._destroyId = 0;
                try {
                    this._disposeResources();
                } catch (error) {
                    console.log(`[Harbor] Actor cleanup error: ${error}`);
                }
            });
            Main.layoutManager.modalDialogGroup.add_child(this._root);
            this._model = new AppModel();
            this._model.enable(() => this._onAppsChanged());
            this._gridDirty = true;
            this._focusId = global.stage.connect('notify::key-focus',
                () => this._queueRefresh());
        } catch (error) {
            this.destroy();
            throw error;
        }
    }

    toggle() {
        try {
            if (this._grab)
                this.close();
            else {
                const event = Clutter.get_current_event();
                const keyCode = event?.type() === Clutter.EventType.KEY_PRESS
                    ? event.get_key_code() : null;
                this.open(keyCode);
            }
        } catch (error) {
            this._fail(error);
        }
    }

    open(openingKeyCode = null) {
        if (!this._root || this._grab)
            return;

        let opened = false;
        try {
            this._ensureGrid();
            this._entry.set_text('');
            this._openingKeyCode = openingKeyCode;
            this._window.remove_all_transitions();
            this._window.opacity = 0;
            this._window.translation_y = LAUNCHER_ANIMATION_OFFSET;
            this._root.show();
            // Match Shell dialogs: retain modal input while allowing system
            // shortcuts such as screenshots. Our toggle is handled locally.
            this._grab = Main.pushModal(this._root, {
                actionMode: Shell.ActionMode.SYSTEM_MODAL,
            });
            this._entry.clutter_text.grab_key_focus();
            this._window.ease({
                opacity: 255,
                translation_y: 0,
                duration: LAUNCHER_ANIMATION_MS,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
            opened = true;
        } catch (error) {
            console.log(`[Harbor] Could not open launcher: ${error}`);
        } finally {
            // Destroy also invokes Main's actor-destroy guard if pushModal
            // threw before returning its handle.
            if (!opened)
                this.destroy();
        }
    }

    close(animate = true) {
        const grab = this._grab;
        this._grab = null;
        try {
            if (grab)
                Main.popModal(grab);
        } finally {
            try {
                this._cancelRefresh();
                this._grid?.cancelTransitions();
            } finally {
                this._openingKeyCode = null;
                this._window?.remove_all_transitions();
                if (animate && grab && this._root && this._window) {
                    const root = this._root;
                    this._window.ease({
                        opacity: 0,
                        translation_y: LAUNCHER_ANIMATION_OFFSET,
                        duration: LAUNCHER_ANIMATION_MS,
                        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                        onComplete: () => root.hide(),
                    });
                } else {
                    this._root?.hide();
                }
            }
        }
    }

    _ensureGrid() {
        if (!this._grid) {
            this._grid = new AppGrid();
            this._grid.enable(
                (app, button) => this._activate(app, button),
                error => this._fail(error));
            this._window.add_child(this._grid.actor);
            this._gridDirty = true;
        }
        if (this._gridDirty) {
            this._grid.setApps(this._model.getApps());
            this._gridDirty = false;
        }
    }

    _onAppsChanged() {
        this._gridDirty = true;
        this._refreshGrid();
    }

    _refreshGrid() {
        if (!this._gridDirty || !this._grab || this._refreshing ||
            global.stage.get_grab_actor() !== this._root)
            return;

        this._refreshing = true;
        try {
            this._ensureGrid();
            const focus = global.stage.get_key_focus();
            if (!focus || !this._root.contains(focus))
                this._entry.clutter_text.grab_key_focus();
        } catch (error) {
            this._fail(error);
        } finally {
            this._refreshing = false;
        }
    }

    _queueRefresh() {
        if (!this._gridDirty || !this._grab || this._refreshing || this._refreshId ||
            global.stage.get_grab_actor() !== this._root)
            return;

        // Focus restoration happens inside Main.popModal(). Wait until that
        // call finishes before rebuilding actors or releasing a failed modal.
        this._refreshId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._refreshId = 0;
            this._refreshGrid();
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelRefresh() {
        if (this._refreshId) {
            GLib.source_remove(this._refreshId);
            this._refreshId = 0;
        }
    }

    _activate(app, button) {
        if (!this._grab)
            return;
        try {
            try {
                activateApp(app, button);
            } finally {
                this.close();
            }
        } catch (error) {
            this._fail(error);
        }
    }

    _onCapturedEvent(event) {
        try {
            return this._handleEvent(event);
        } catch (error) {
            this._fail(error);
            return Clutter.EVENT_STOP;
        }
    }

    _handleEvent(event) {
        // During the short close fade the modal has already been released.
        if (!this._grab)
            return Clutter.EVENT_STOP;

        const type = event.type();
        if (type === Clutter.EventType.KEY_RELEASE &&
            event.get_key_code() === this._openingKeyCode)
            this._openingKeyCode = null;

        if (type === Clutter.EventType.KEY_PRESS) {
            if (event.get_key_symbol() === Clutter.KEY_Escape) {
                this.close();
                return Clutter.EVENT_STOP;
            }

            const action = global.display.get_keybinding_action(
                event.get_key_code(), event.get_state());
            if (action === this._toggleAction) {
                // Holding the opening shortcut must not close on repeat.
                if (event.get_key_code() !== this._openingKeyCode)
                    this.close();
                return Clutter.EVENT_STOP;
            }

            const focus = global.stage.get_key_focus();
            const fromEntry = focus && this._entry.contains(focus);
            const symbol = event.get_key_symbol();
            const editingText = fromEntry && this._entry.get_text() !== '' &&
                (symbol === Clutter.KEY_Left || symbol === Clutter.KEY_Right);
            if (!editingText && this._grid?.handleKey(event, fromEntry))
                return Clutter.EVENT_STOP;

            if (!fromEntry && symbol === Clutter.KEY_Up) {
                this._entry.clutter_text.grab_key_focus();
                return Clutter.EVENT_STOP;
            }
            if ((symbol === Clutter.KEY_Tab || symbol === Clutter.KEY_ISO_Left_Tab) &&
                global.focus_manager.navigate_from_event(event))
                return Clutter.EVENT_STOP;
        }

        if (Main.keyboard.maybeHandleEvent(event))
            return Clutter.EVENT_STOP;

        if (type === Clutter.EventType.BUTTON_PRESS ||
            type === Clutter.EventType.TOUCH_BEGIN) {
            const target = global.stage.get_event_actor(event);
            if (!target || !this._window.contains(target)) {
                this.close();
                return Clutter.EVENT_STOP;
            }
        }

        return Clutter.EVENT_PROPAGATE;
    }

    _fail(error) {
        console.log(`[Harbor] Launcher error; closing: ${error}`);
        try {
            this.destroy();
        } catch (cleanupError) {
            console.log(`[Harbor] Launcher cleanup error: ${cleanupError}`);
        }
    }

    destroy() {
        try {
            this.close(false);
        } finally {
            try {
                this._disposeResources();
            } finally {
                const root = this._root;
                this._root = null;
                this._window = null;
                this._entry = null;
                this._toggleAction = null;
                if (root) {
                    if (this._eventId)
                        root.disconnect(this._eventId);
                    if (this._destroyId)
                        root.disconnect(this._destroyId);
                    this._eventId = 0;
                    this._destroyId = 0;
                    root.destroy();
                }
            }
        }
    }

    _disposeResources() {
        const model = this._model;
        const grid = this._grid;
        const focusGroup = this._focusGroup;
        const focusId = this._focusId;
        this._model = null;
        this._grid = null;
        this._focusGroup = null;
        this._focusId = 0;
        this._gridDirty = false;
        try {
            this._cancelRefresh();
            if (focusId)
                global.stage.disconnect(focusId);
        } finally {
            try {
                model?.destroy();
            } finally {
                try {
                    grid?.destroy();
                } finally {
                    if (focusGroup)
                        global.focus_manager.remove_group(focusGroup);
                }
            }
        }
    }
}
