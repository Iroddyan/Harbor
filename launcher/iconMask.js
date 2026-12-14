import {
    PWA_ICON_EDGE_SMOOTHING,
    PWA_ICON_SQUIRCLE_POWER,
} from '../constants.js';

// Decode at the target scale first. This small, one-time alpha mask needs no
// paint callback or effect, and keeps transparent source pixels transparent.
export function maskIcon(pixels, width, height, rowstride, channels, size) {
    const output = new Uint8Array(size * size * 4);
    const offsetX = Math.floor((size - width) / 2);
    const offsetY = Math.floor((size - height) / 2);
    const radius = size / 2;

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const source = y * rowstride + x * channels;
            const targetX = x + offsetX;
            const targetY = y + offsetY;
            const target = (targetY * size + targetX) * 4;
            const nx = Math.abs((targetX + 0.5 - radius) / radius);
            const ny = Math.abs((targetY + 0.5 - radius) / radius);
            const distance = (nx ** PWA_ICON_SQUIRCLE_POWER +
                ny ** PWA_ICON_SQUIRCLE_POWER) ** (1 / PWA_ICON_SQUIRCLE_POWER);
            const coverage = Math.max(0, Math.min(1,
                (1 - distance) * radius / PWA_ICON_EDGE_SMOOTHING + 0.5));

            output[target] = pixels[source];
            output[target + 1] = pixels[source + 1];
            output[target + 2] = pixels[source + 2];
            output[target + 3] = Math.round(
                (channels === 4 ? pixels[source + 3] : 255) * coverage);
        }
    }
    return output;
}
