import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';

import * as ParentalControlsManager from
    'resource:///org/gnome/shell/misc/parentalControlsManager.js';

export class AppModel {
    enable(onChanged) {
        if (this._appSystem)
            return;

        this._onChanged = onChanged;
        this._apps = null;
        try {
            this._appSystem = Shell.AppSystem.get_default();
            this._parentalControlsManager = ParentalControlsManager.getDefault();
            this._installedId = this._appSystem.connect('installed-changed',
                () => this._invalidate());
            this._filterId = this._parentalControlsManager.connect('app-filter-changed',
                () => this._invalidate());
        } catch (error) {
            this.destroy();
            throw error;
        }
    }

    getApps() {
        if (!this._appSystem)
            return [];
        if (this._apps)
            return this._apps;

        const apps = [];
        for (const info of this._appSystem.get_installed()) {
            let id;
            try {
                id = info.get_id();
            } catch {
                // Match the stock grid's invalid file-encoding guard.
                continue;
            }

            if (!this._parentalControlsManager.shouldShowApp(info))
                continue;

            const app = this._appSystem.lookup_app(id);
            if (app)
                apps.push(app);
        }

        apps.sort((a, b) => a.get_name().localeCompare(b.get_name()) ||
            a.get_id().localeCompare(b.get_id()));
        this._apps = apps;
        return this._apps;
    }

    _invalidate() {
        this._apps = null;
        this._onChanged?.();
    }

    destroy() {
        const appSystem = this._appSystem;
        const parentalControlsManager = this._parentalControlsManager;
        const installedId = this._installedId;
        const filterId = this._filterId;
        this._appSystem = null;
        this._parentalControlsManager = null;
        this._installedId = 0;
        this._filterId = 0;
        this._onChanged = null;
        this._apps = null;

        try {
            if (installedId)
                appSystem.disconnect(installedId);
        } finally {
            if (filterId)
                parentalControlsManager.disconnect(filterId);
        }
    }
}

export function activateApp(app, button) {
    const event = Clutter.get_current_event();
    const modifiers = event ? event.get_state() : 0;
    const isMiddleButton = button && button === Clutter.BUTTON_MIDDLE;
    const isCtrlPressed = (modifiers & Clutter.ModifierType.CONTROL_MASK) !== 0;
    const openNewWindow = app.can_open_new_window() &&
        app.state === Shell.AppState.RUNNING &&
        (isCtrlPressed || isMiddleButton);

    if (openNewWindow)
        app.open_new_window(-1);
    else
        app.activate();
}
