import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import vm from 'node:vm';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appId = 'a'.repeat(32);

// Drive each callback explicitly, including callbacks delivered after cancellation.
// These tests exercise Harbor's real loader and pixel mask without a Shell process.
async function loadPwaIcon(options = {}) {
    const state = {
        logs: [], loads: [], decodes: [], closes: [], uploads: [], actors: [],
        finishLoads: 0, finishDecodes: 0, swaps: 0,
    };
    class Cancellable {
        cancelled = false;
        cancel() { this.cancelled = true; }
        is_cancelled() { return this.cancelled; }
    }
    class Bytes {
        constructor(data) { this.data = data; }
        get_data() { return this.data; }
    }
    const stream = {
        close_async(priority, cancellable, callback) {
            state.closes.push({priority, cancellable});
            callback(this, {});
        },
        close_finish() { return true; },
    };
    class FileIcon {
        get_file() { return {get_path: () => options.localPath === false ? null : '/icons/pwa.png'}; }
        load_async(size, cancellable, callback) {
            if (options.startLoadFailure)
                throw new Error('load could not start');
            state.loads.push({size, cancellable, callback});
        }
        load_finish(result) {
            state.finishLoads++;
            if (result.error)
                throw result.error;
            return [stream, 'image/png'];
        }
    }
    class Actor {
        constructor(properties) {
            if (options.actorFailure)
                throw new Error('actor creation failed');
            Object.assign(this, properties);
            this.destroyed = false;
            state.actors.push(this);
        }
        destroy() { this.destroyed = true; }
    }
    const coglContext = {};
    const scale = options.scale ?? 1;
    const size = 64 * scale;
    const pixbuf = {
        width: size, height: size, rowstride: size * 4, n_channels: 4,
        read_pixel_bytes: () => new Bytes(new Uint8Array(size * size * 4).fill(255)),
    };
    const info = {
        get_string(key) {
            if (options.metadataFailure)
                throw new Error('invalid desktop metadata');
            if (key === 'Exec')
                return options.exec ?? `/usr/bin/google-chrome --profile-directory=Default --app-id=${appId}`;
            if (key === 'StartupWMClass')
                return options.wmClass ?? `crx_${appId}`;
            throw new Error(`Unexpected metadata key: ${key}`);
        },
        get_icon: () => options.nonFileIcon ? {} : new FileIcon(),
    };
    const app = {get_app_info: () => info, get_id: () => `chrome-${appId}-Default.desktop`};
    const fallback = {destroyed: false, destroy() { this.destroyed = true; }};
    const bin = {
        child: fallback,
        get_child() { return this.child; },
        set_child(child) {
            if (options.swapFailure)
                throw new Error('actor replacement failed');
            state.swaps++;
            this.child = child;
        },
    };
    const synthetic = new Map(Object.entries({
        'gi://Clutter': {default: {Actor}},
        'gi://Cogl': {default: {PixelFormat: {RGBA_8888: 9}}},
        'gi://Gio': {default: {FileIcon, Cancellable}},
        'gi://GLib': {default: {
            PRIORITY_DEFAULT: 0,
            Bytes,
            shell_parse_argv(exec) {
                if (options.parseFailure)
                    throw new Error('unbalanced desktop Exec quotes');
                return [true, exec.split(/\s+/)];
            },
        }},
        'gi://GdkPixbuf': {default: {Pixbuf: {
            new_from_stream_at_scale_async(input, width, height, preserveAspect, cancellable, callback) {
                if (options.startDecodeFailure)
                    throw new Error('decode could not start');
                state.decodes.push({input, width, height, preserveAspect, cancellable, callback});
            },
            new_from_stream_finish(result) {
                state.finishDecodes++;
                if (result.error)
                    throw result.error;
                return pixbuf;
            },
        }}},
        'gi://St': {default: {
            ThemeContext: {get_for_stage: () => ({scale_factor: scale})},
            ImageContent: {
                new_with_preferred_size(width, height) {
                    const content = {
                        width, height,
                        set_bytes(context, bytes, format, imageWidth, imageHeight, rowstride) {
                            if (options.uploadFailure === 'throw')
                                throw new Error('texture upload failed');
                            state.uploads.push({context, bytes, format, width: imageWidth, height: imageHeight, rowstride, content});
                            return options.uploadFailure !== 'false';
                        },
                    };
                    return content;
                },
            },
        }},
    }));
    const context = vm.createContext({
        global: {stage: {context: {get_backend: () => ({get_cogl_context: () => coglContext})}}},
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
            module = new vm.SourceTextModule(await readFile(identifier, 'utf8'), {context, identifier});
        }
        modules.set(identifier, module);
        await module.link((specifier, referringModule) => moduleFor(synthetic.has(specifier)
            ? specifier : path.resolve(path.dirname(referringModule.identifier), specifier)));
        return module;
    }
    const module = await moduleFor(path.join(projectRoot, 'launcher/pwaIcon.js'));
    await module.evaluate();
    const cancel = module.namespace.roundPwaIcon(app, bin);
    return {
        state, bin, fallback, cancel, coglContext,
        finishLoad(error) {
            assert.equal(state.loads.length, 1);
            state.loads[0].callback(new FileIcon(), {error});
        },
        finishDecode(error) {
            assert.equal(state.decodes.length, 1);
            state.decodes[0].callback(null, {error});
        },
    };
}

function assertFallback(harness) {
    assert.equal(harness.bin.child, harness.fallback);
    assert.equal(harness.fallback.destroyed, false);
    assert.equal(harness.state.swaps, 0);
}

function assertClosed(harness) {
    assert.equal(harness.state.closes.length, 1, 'The icon stream must be closed once');
    assert.equal(harness.state.closes[0].cancellable, null, 'A cancelled request must not cancel stream cleanup');
}

for (const [description, options] of [
    ['native app', {exec: '/usr/bin/native-app', wmClass: 'NativeApp'}],
    ['browser window with no app id', {exec: '/usr/bin/google-chrome', wmClass: `crx_${appId}`}],
    ['different app id in class', {wmClass: `crx_${'b'.repeat(32)}`}],
    ['app-id-like substring', {exec: `/usr/bin/google-chrome --not-app-id=${appId}`}],
    ['malformed app id', {exec: '/usr/bin/google-chrome --app-id=bad', wmClass: 'crx_bad'}],
    ['themed icon', {nonFileIcon: true}],
    ['nonlocal icon', {localPath: false}],
]) {
    test(`${description} retains its stock icon without starting an image request`, async () => {
        const harness = await loadPwaIcon(options);
        assert.equal(harness.cancel, null);
        assert.equal(harness.state.loads.length, 0);
        assertFallback(harness);
    });
}

test('matching PWA loads at display scale and replaces the fallback only after masked upload succeeds', async () => {
    const harness = await loadPwaIcon({scale: 2});
    assert.equal(typeof harness.cancel, 'function');
    assert.equal(harness.state.loads[0].size, 128);
    assertFallback(harness);
    harness.finishLoad();
    assertFallback(harness);
    const decode = harness.state.decodes[0];
    assert.equal(decode.width, 128);
    assert.equal(decode.height, 128);
    assert.equal(decode.preserveAspect, true);
    assert.equal(decode.cancellable, harness.state.loads[0].cancellable);
    harness.finishDecode();
    assertClosed(harness);
    assert.equal(harness.fallback.destroyed, true);
    assert.equal(harness.state.swaps, 1);
    const upload = harness.state.uploads[0];
    assert.equal(upload.context, harness.coglContext);
    assert.equal(upload.width, 128);
    assert.equal(upload.height, 128);
    assert.equal(upload.rowstride, 512);
    assert.equal(upload.bytes.get_data()[3], 0, 'The square image corner must become transparent');
    assert.equal(upload.bytes.get_data()[(64 * 128 + 64) * 4 + 3], 255, 'The icon center must remain opaque');
    assert.equal(harness.bin.child.width, 64);
    assert.equal(harness.bin.child.height, 64);
    assert.equal(harness.state.logs.length, 0);
});

for (const [description, options, phase] of [
    ['load failure', {}, 'load'],
    ['decode failure', {}, 'decode'],
    ['upload exception', {uploadFailure: 'throw'}, 'finish'],
    ['upload rejection', {uploadFailure: 'false'}, 'finish'],
    ['actor creation failure', {actorFailure: true}, 'finish'],
    ['replacement failure', {swapFailure: true}, 'finish'],
]) {
    test(`${description} keeps the stock icon and logs once`, async () => {
        const harness = await loadPwaIcon(options);
        harness.finishLoad(phase === 'load' ? new Error('failed loading') : undefined);
        if (phase !== 'load')
            harness.finishDecode(phase === 'decode' ? new Error('failed decoding') : undefined);
        assertFallback(harness);
        if (phase !== 'load')
            assertClosed(harness);
        assert.equal(harness.state.logs.length, 1);
        assert.match(harness.state.logs[0], /\[Harbor\]/);
        assert.ok(harness.state.actors.every(actor => actor.destroyed), 'A failed replacement must not retain an unattached actor');
    });
}

for (const [description, options] of [
    ['malformed desktop command', {parseFailure: true}],
    ['unreadable desktop metadata', {metadataFailure: true}],
    ['request startup failure', {startLoadFailure: true}],
]) {
    test(`${description} leaves a usable fallback`, async () => {
        const harness = await loadPwaIcon(options);
        assertFallback(harness);
        assert.equal(harness.state.loads.length, 0);
        assert.ok(harness.state.logs.length <= 1);
    });
}

test('decode startup failure closes the stream and keeps the stock icon', async () => {
    const harness = await loadPwaIcon({startDecodeFailure: true});
    harness.finishLoad();
    assertFallback(harness);
    assertClosed(harness);
    assert.equal(harness.state.logs.length, 1);
});

test('cancellation before load finishes still finishes and closes a late successful stream', async () => {
    const harness = await loadPwaIcon();
    harness.cancel();
    harness.cancel();
    assert.equal(harness.state.loads[0].cancellable.is_cancelled(), true);
    harness.finishLoad();
    assert.equal(harness.state.finishLoads, 1);
    assert.equal(harness.state.decodes.length, 0);
    assertClosed(harness);
    assertFallback(harness);
    assert.equal(harness.state.logs.length, 0);
});

test('cancellation during decode waits for the read to finish, closes the stream, and never swaps actors', async () => {
    const harness = await loadPwaIcon();
    harness.finishLoad();
    harness.cancel();
    assert.equal(harness.state.closes.length, 0, 'Do not close a stream with a decode operation pending');
    harness.finishDecode();
    assert.equal(harness.state.finishDecodes, 1);
    assertClosed(harness);
    assert.equal(harness.state.uploads.length, 0);
    assertFallback(harness);
    assert.equal(harness.state.logs.length, 0);
});

test('cancelled decode errors remain quiet and still close the stream', async () => {
    const harness = await loadPwaIcon();
    harness.finishLoad();
    harness.cancel();
    harness.finishDecode(new Error('cancelled'));
    assertClosed(harness);
    assertFallback(harness);
    assert.equal(harness.state.logs.length, 0);
});

test('late cancellation after success does not destroy the displayed masked icon', async () => {
    const harness = await loadPwaIcon();
    harness.finishLoad();
    harness.finishDecode();
    const displayed = harness.bin.child;
    harness.cancel();
    harness.cancel();
    assert.equal(harness.bin.child, displayed);
    assert.equal(displayed.destroyed, false);
    assert.equal(harness.state.swaps, 1);
    assertClosed(harness);
});
