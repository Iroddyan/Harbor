import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {
    BORDER_WIDTH,
    SEARCH_ENTRY_PADDING,
    SEARCH_ENTRY_RADIUS,
    SEARCH_ENTRY_WIDTH,
} from '../constants.js';

export function createSearchEntry() {
    return new St.Entry({
        style_class: 'harbor-search-entry',
        style: `padding: ${SEARCH_ENTRY_PADDING}px; ` +
            `border-radius: ${SEARCH_ENTRY_RADIUS}px; ` +
            `border-width: ${BORDER_WIDTH}px;`,
        width: SEARCH_ENTRY_WIDTH,
        x_align: Clutter.ActorAlign.CENTER,
        can_focus: true,
        hint_text: 'Search apps…',
    });
}
