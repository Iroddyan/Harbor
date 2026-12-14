import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {DEV_KEYBINDING} from './constants.js';
import {Launcher} from './launcher/launcher.js';

export default class HarborExtension extends Extension {
    enable() {
        const safeModePath = GLib.build_filenamev([
            GLib.get_home_dir(), '.config', 'harbor', 'SAFE_MODE',
        ]);
        if (GLib.file_test(safeModePath, GLib.FileTest.EXISTS))
            return;

        try {
            this._settings = this.getSettings();
            this._launcher = new Launcher();
            this._bindingAction = Main.wm.addKeybinding(
                DEV_KEYBINDING,
                this._settings,
                Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
                Shell.ActionMode.NORMAL,
                () => this._launcher.toggle());
            if (this._bindingAction === Meta.KeyBindingAction.NONE)
                throw new Error('Could not register the launcher shortcut');

            this._launcher.enable(this._bindingAction);
            console.log('[Harbor] M2 enabled');
        } catch (error) {
            this.disable();
            throw error;
        }
    }

    disable() {
        try {
            this._launcher?.destroy();
        } finally {
            this._launcher = null;
            if (this._bindingAction !== undefined &&
                this._bindingAction !== Meta.KeyBindingAction.NONE)
                Main.wm.removeKeybinding(DEV_KEYBINDING);
            this._bindingAction = undefined;
            this._settings = null;
        }
    }
}
