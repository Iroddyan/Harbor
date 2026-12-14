import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {APP_ICON_SIZE} from '../constants.js';
import {maskIcon} from './iconMask.js';

function getPwaFileIcon(app) {
    try {
        const info = app.get_app_info();
        if (typeof info?.get_string !== 'function')
            return null;

        const [parsed, argv] = GLib.shell_parse_argv(info.get_string('Exec') ?? '');
        if (!parsed)
            return null;

        const appIds = argv
            .map(argument => /^--app-id=([a-p]{32})$/.exec(argument)?.[1])
            .filter(Boolean);
        if (appIds.length !== 1 ||
            info.get_string('StartupWMClass') !== `crx_${appIds[0]}`)
            return null;

        const icon = info.get_icon();
        if (!(icon instanceof Gio.FileIcon) || !icon.get_file().get_path())
            return null;

        return icon;
    } catch {
        return null;
    }
}

/**
 * Replace a Chromium PWA's native icon only after its rounded texture is ready.
 * The returned cleanup cancels pending work before the grid destroys its bin.
 */
export function roundPwaIcon(app, bin) {
    const icon = getPwaFileIcon(app);
    if (!icon)
        return null;

    const cancellable = new Gio.Cancellable();
    let targetBin = bin;
    let stream = null;
    let decoding = false;
    let errorLogged = false;

    function report(error) {
        if (errorLogged || !targetBin || cancellable.is_cancelled())
            return;

        errorLogged = true;
        console.log(`[Harbor] PWA icon ${app.get_id()}: ${error.message ?? error}`);
    }

    function closeStream() {
        if (!stream || decoding)
            return;

        const closingStream = stream;
        stream = null;
        try {
            // Closing must still run after the loading token was cancelled.
            closingStream.close_async(GLib.PRIORITY_DEFAULT, null, (source, result) => {
                try {
                    source.close_finish(result);
                } catch (error) {
                    report(error);
                }
            });
        } catch (error) {
            report(error);
        }
    }

    function cancel() {
        targetBin = null;
        cancellable.cancel();
        closeStream();
    }

    try {
        const {scale_factor: scaleFactor} = St.ThemeContext.get_for_stage(global.stage);
        const size = APP_ICON_SIZE * scaleFactor;
        icon.load_async(size, cancellable, (source, result) => {
            try {
                [stream] = source.load_finish(result);
                if (!stream)
                    throw new Error('The icon did not provide an image stream');

                if (!targetBin || cancellable.is_cancelled()) {
                    closeStream();
                    return;
                }

                decoding = true;
                GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(
                    stream, size, size, true, cancellable, (_source, decodedResult) => {
                        try {
                            const pixbuf = GdkPixbuf.Pixbuf.new_from_stream_finish(decodedResult);
                            if (!targetBin || cancellable.is_cancelled())
                                return;

                            const pixels = maskIcon(
                                pixbuf.read_pixel_bytes().get_data(),
                                pixbuf.width, pixbuf.height, pixbuf.rowstride,
                                pixbuf.n_channels, size);
                            const content = St.ImageContent.new_with_preferred_size(
                                APP_ICON_SIZE, APP_ICON_SIZE);
                            const context = global.stage.context.get_backend().get_cogl_context();
                            if (!content.set_bytes(context, new GLib.Bytes(pixels),
                                Cogl.PixelFormat.RGBA_8888, size, size, size * 4))
                                throw new Error('The rounded icon texture could not be uploaded');

                            const actor = new Clutter.Actor({
                                width: APP_ICON_SIZE,
                                height: APP_ICON_SIZE,
                                content,
                            });
                            const previousIcon = targetBin.get_child();
                            try {
                                targetBin.set_child(actor);
                            } catch (error) {
                                actor.destroy();
                                throw error;
                            }
                            previousIcon?.destroy();
                        } catch (error) {
                            report(error);
                        } finally {
                            decoding = false;
                            closeStream();
                        }
                    });
            } catch (error) {
                decoding = false;
                report(error);
                closeStream();
            }
        });
    } catch (error) {
        report(error);
        closeStream();
    }

    return cancel;
}
