import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {roundPwaIcon} from './pwaIcon.js';

import {
    APP_CELL_PADDING,
    APP_CELL_RADIUS,
    APP_ICON_SIZE,
    APP_LABEL_GAP,
    APP_LABEL_HEIGHT,
    BORDER_WIDTH,
    GRID_CELL_HEIGHT,
    GRID_CELL_WIDTH,
    GRID_COLUMNS,
    GRID_ROWS,
    GRID_ROW_GAP,
    GRID_VERTICAL_GAP,
    PAGE_ANIMATION_MS,
    PAGE_DOT_BUTTON_SIZE,
    PAGE_DOT_GAP,
    PAGE_DOT_SIZE,
    SCROLL_DEBOUNCE_MS,
} from '../constants.js';

export class AppGrid {
    enable(onActivate, onError) {
        this._onActivate = onActivate;
        this._onError = onError;
        this._connections = [];
        this._itemConnections = [];
        this._iconLoads = [];
        this._apps = [];
        this._buttons = [];
        this._pages = [];
        this._dots = [];
        this._page = 0;
        this._lastScrollTime = null;
        this._width = GRID_COLUMNS * GRID_CELL_WIDTH;
        this._height = GRID_ROWS * GRID_CELL_HEIGHT + (GRID_ROWS - 1) * GRID_ROW_GAP;
        this.actor = new St.BoxLayout({
            style_class: 'harbor-app-grid',
            style: `spacing: ${GRID_VERTICAL_GAP}px;`,
            orientation: Clutter.Orientation.VERTICAL,
            x_align: Clutter.ActorAlign.CENTER,
            y_expand: true,
        });

        try {
            this._viewport = new St.Widget({
                style_class: 'harbor-grid-viewport',
                layout_manager: new Clutter.FixedLayout(),
                width: this._width,
                height: this._height,
                clip_to_allocation: true,
                reactive: true,
                y_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            this.actor.add_child(this._viewport);
            this._strip = new St.Widget({
                layout_manager: new Clutter.FixedLayout(),
                width: this._width,
                height: this._height,
            });
            this._viewport.add_child(this._strip);
            this._dotBox = new St.BoxLayout({
                style_class: 'harbor-page-dots',
                style: `spacing: ${PAGE_DOT_GAP}px;`,
                x_align: Clutter.ActorAlign.CENTER,
                visible: false,
            });
            this.actor.add_child(this._dotBox);
            this._connect(this._viewport, 'scroll-event',
                (_actor, event) => this._onScroll(event), this._connections);
        } catch (error) {
            this.destroy();
            throw error;
        }
    }

    setApps(apps) {
        const focusedIndex = this._focusedIndex();
        const focusedId = focusedIndex >= 0
            ? this._apps[focusedIndex].get_id() : null;
        this.cancelTransitions();
        this._clearItems();
        this._apps = [...apps];
        const pageCount = Math.ceil(apps.length / this._pageSize());
        this._strip.width = Math.max(pageCount, 1) * this._width;

        for (let page = 0; page < pageCount; page++)
            this._createPage(page);
        for (let index = 0; index < apps.length; index++)
            this._createCell(apps[index], index);
        for (let page = 0; page < pageCount; page++)
            this._createDot(page);

        if (apps.length === 0)
            this._createEmptyLabel();
        this._dotBox.visible = pageCount > 1;

        let nextFocus = -1;
        if (focusedId !== null) {
            nextFocus = apps.findIndex(app => app.get_id() === focusedId);
            if (nextFocus < 0 && apps.length > 0)
                nextFocus = Math.min(focusedIndex, apps.length - 1);
            if (nextFocus >= 0)
                this._page = Math.floor(nextFocus / this._pageSize());
        }
        this._page = this._clampPage(this._page);
        this._updatePageState();
        this._strip.translation_x = -this._page * this._width;
        if (nextFocus >= 0)
            this._buttons[nextFocus].grab_key_focus();
    }

    _createPage(page) {
        const actor = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            x: page * this._width,
            width: this._width,
            height: this._height,
        });
        this._strip.add_child(actor);
        this._pages.push(actor);
    }

    _createCell(app, index) {
        const position = index % this._pageSize();
        const button = new St.Button({
            style_class: 'harbor-app-cell',
            style: `padding: ${APP_CELL_PADDING}px; ` +
                `border-radius: ${APP_CELL_RADIUS}px; ` +
                `border-width: ${BORDER_WIDTH}px;`,
            x: position % GRID_COLUMNS * GRID_CELL_WIDTH,
            y: Math.floor(position / GRID_COLUMNS) * (GRID_CELL_HEIGHT + GRID_ROW_GAP),
            width: GRID_CELL_WIDTH,
            height: GRID_CELL_HEIGHT,
            button_mask: St.ButtonMask.ONE | St.ButtonMask.TWO,
            accessible_name: app.get_name(),
            can_focus: false,
            reactive: false,
        });
        this._pages[Math.floor(index / this._pageSize())].add_child(button);
        this._buttons.push(button);
        const content = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style: `spacing: ${APP_LABEL_GAP}px;`,
            width: GRID_CELL_WIDTH - 2 * (APP_CELL_PADDING + BORDER_WIDTH),
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        button.set_child(content);
        const iconBin = new St.Bin({x_align: Clutter.ActorAlign.CENTER});
        content.add_child(iconBin);
        iconBin.set_child(app.create_icon_texture(APP_ICON_SIZE));
        const cancelIconLoad = roundPwaIcon(app, iconBin);
        if (cancelIconLoad)
            this._iconLoads.push(cancelIconLoad);
        const label = new St.Label({
            style_class: 'harbor-app-label',
            text: app.get_name(),
            width: GRID_CELL_WIDTH - 2 * (APP_CELL_PADDING + BORDER_WIDTH),
            height: APP_LABEL_HEIGHT,
            x_align: Clutter.ActorAlign.CENTER,
        });
        content.add_child(label);
        label.clutter_text.set({
            single_line_mode: false,
            line_wrap: true,
            line_wrap_mode: Pango.WrapMode.WORD_CHAR,
            ellipsize: Pango.EllipsizeMode.END,
            line_alignment: Pango.Alignment.CENTER,
        });
        button.label_actor = label;
        this._connect(button, 'clicked', (_actor, mouseButton) =>
            this._onActivate(app, mouseButton), this._itemConnections);
    }

    _createDot(page) {
        const button = new St.Button({
            style_class: 'harbor-page-dot',
            width: PAGE_DOT_BUTTON_SIZE,
            height: PAGE_DOT_BUTTON_SIZE,
            accessible_name: `Page ${page + 1}`,
            can_focus: true,
            reactive: true,
        });
        this._dotBox.add_child(button);
        this._dots.push(button);
        button.set_child(new St.Widget({
            style_class: 'harbor-page-dot-icon',
            style: `border-radius: ${PAGE_DOT_SIZE / 2}px;`,
            width: PAGE_DOT_SIZE,
            height: PAGE_DOT_SIZE,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        this._connect(button, 'clicked', () => this.showPage(page),
            this._itemConnections);
    }

    _createEmptyLabel() {
        const bin = new St.Bin({width: this._width, height: this._height});
        this._strip.add_child(bin);
        bin.set_child(new St.Label({
            style_class: 'harbor-grid-empty',
            text: 'No apps to show',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        }));
    }

    showPage(page, focus = false) {
        const focusedIndex = this._focusedIndex();
        const nextPage = this._clampPage(page);
        const changed = nextPage !== this._page;
        this._page = nextPage;
        this._updatePageState();
        if (changed) {
            this._strip.remove_all_transitions();
            this._strip.ease({
                translation_x: -nextPage * this._width,
                duration: PAGE_ANIMATION_MS,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }
        if (focus || focusedIndex >= 0) {
            const position = focus ? 0 : focusedIndex % this._pageSize();
            this._focusPosition(position);
        }
    }

    handleKey(event, fromEntry = false) {
        const key = event.get_key_symbol();
        if (fromEntry) {
            if (key === Clutter.KEY_Down) {
                this._focusPosition(0);
                return true;
            }
            if (key === Clutter.KEY_Left || key === Clutter.KEY_Right) {
                this.showPage(this._page + (key === Clutter.KEY_Left ? -1 : 1));
                return true;
            }
            return false;
        }

        const index = this._focusedIndex();
        if (index < 0) {
            if (key === Clutter.KEY_Left || key === Clutter.KEY_Right) {
                this.showPage(this._page + (key === Clutter.KEY_Left ? -1 : 1));
                return true;
            }
            return false;
        }
        if (key === Clutter.KEY_Return || key === Clutter.KEY_KP_Enter) {
            this._onActivate(this._apps[index], Clutter.BUTTON_PRIMARY);
            return true;
        }
        return this._moveFocus(key, index % this._pageSize());
    }

    _moveFocus(key, position) {
        const row = Math.floor(position / GRID_COLUMNS);
        const column = position % GRID_COLUMNS;
        if (key === Clutter.KEY_Up && row === 0)
            return false;
        if (key === Clutter.KEY_Up || key === Clutter.KEY_Down) {
            const nextRow = row + (key === Clutter.KEY_Up ? -1 : 1);
            if (nextRow < GRID_ROWS)
                this._focusPosition(nextRow * GRID_COLUMNS + column);
            return true;
        }
        if (key !== Clutter.KEY_Left && key !== Clutter.KEY_Right)
            return false;

        const delta = key === Clutter.KEY_Left ? -1 : 1;
        const nextColumn = column + delta;
        if (nextColumn >= 0 && nextColumn < GRID_COLUMNS) {
            this._focusPosition(position + delta);
        } else {
            const nextPage = this._clampPage(this._page + delta);
            if (nextPage !== this._page) {
                this.showPage(nextPage);
                const edgeColumn = delta > 0 ? 0 : GRID_COLUMNS - 1;
                this._focusPosition(row * GRID_COLUMNS + edgeColumn);
            }
        }
        return true;
    }

    _focusPosition(position) {
        const start = this._page * this._pageSize();
        const end = Math.min(start + this._pageSize(), this._buttons.length) - 1;
        if (end >= start)
            this._buttons[Math.min(start + position, end)].grab_key_focus();
    }

    _focusedIndex() {
        const focus = global.stage.key_focus;
        if (!focus)
            return -1;
        return this._buttons.findIndex(button =>
            button === focus || button.contains(focus));
    }

    _updatePageState() {
        for (let index = 0; index < this._buttons.length; index++) {
            const current = Math.floor(index / this._pageSize()) === this._page;
            this._buttons[index].can_focus = current;
            this._buttons[index].reactive = current;
        }
        for (let page = 0; page < this._dots.length; page++) {
            if (page === this._page)
                this._dots[page].add_style_pseudo_class('active');
            else
                this._dots[page].remove_style_pseudo_class('active');
        }
    }

    _onScroll(event) {
        if (!this._viewport.mapped)
            return Clutter.EVENT_PROPAGATE;
        const direction = event.get_scroll_direction();
        let delta = 0;
        if (direction === Clutter.ScrollDirection.UP ||
            direction === Clutter.ScrollDirection.LEFT)
            delta = -1;
        else if (direction === Clutter.ScrollDirection.DOWN ||
                 direction === Clutter.ScrollDirection.RIGHT)
            delta = 1;
        else if (direction === Clutter.ScrollDirection.SMOOTH) {
            const [dx, dy] = event.get_scroll_delta();
            delta = Math.sign(Math.abs(dx) > Math.abs(dy) ? dx : dy);
        }
        if (delta !== 0) {
            const now = GLib.get_monotonic_time() / 1000;
            if (this._lastScrollTime === null ||
                now - this._lastScrollTime >= SCROLL_DEBOUNCE_MS) {
                this._lastScrollTime = now;
                this.showPage(this._page + delta);
            }
        }
        return Clutter.EVENT_STOP;
    }

    cancelTransitions() {
        this._strip?.remove_all_transitions();
        if (this._strip)
            this._strip.translation_x = -this._page * this._width;
        this._lastScrollTime = null;
    }

    _pageSize() {
        return GRID_COLUMNS * GRID_ROWS;
    }

    _clampPage(page) {
        const last = Math.max(Math.ceil(this._apps.length / this._pageSize()) - 1, 0);
        return Math.max(0, Math.min(page, last));
    }

    _connect(actor, signal, callback, connections) {
        const id = actor.connect(signal, (...args) => {
            try {
                return callback(...args);
            } catch (error) {
                this._onError?.(error);
                return Clutter.EVENT_STOP;
            }
        });
        connections.push([actor, id]);
    }

    _disconnect(connections) {
        let firstError = null;
        for (const [actor, id] of connections.splice(0)) {
            try {
                actor.disconnect(id);
            } catch (error) {
                firstError ??= error;
            }
        }
        if (firstError)
            throw firstError;
    }

    _clearItems() {
        this._cancelIconLoads();
        this._disconnect(this._itemConnections);
        this._buttons = [];
        this._pages = [];
        this._dots = [];
        for (const actor of this._strip.get_children())
            actor.destroy();
        for (const actor of this._dotBox.get_children())
            actor.destroy();
    }

    _cancelIconLoads() {
        for (const cancel of this._iconLoads?.splice(0) ?? [])
            cancel();
    }

    destroy() {
        const actor = this.actor;
        try {
            this._cancelIconLoads();
            this.cancelTransitions();
            this._disconnect([
                ...(this._connections ?? []),
                ...(this._itemConnections ?? []),
            ]);
        } finally {
            this.actor = null;
            this._viewport = null;
            this._strip = null;
            this._dotBox = null;
            this._connections = [];
            this._itemConnections = [];
            this._apps = [];
            this._buttons = [];
            this._pages = [];
            this._dots = [];
            this._onActivate = null;
            this._onError = null;
            actor?.destroy();
        }
    }
}
