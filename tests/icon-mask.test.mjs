import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const context = vm.createContext({Uint8Array});
const constants = new vm.SourceTextModule(
    await readFile(new URL('../constants.js', import.meta.url), 'utf8'), {context});
await constants.link(() => { throw new Error('Unexpected constants import'); });
const module = new vm.SourceTextModule(
    await readFile(new URL('../launcher/iconMask.js', import.meta.url), 'utf8'), {context});
await module.link(() => constants);
await module.evaluate();
const {maskIcon} = module.namespace;

test('squircle removes corners, keeps flat edges and antialiases the curved boundary', () => {
    const size = 64;
    const input = new Uint8Array(size * size * 4).fill(255);
    const output = maskIcon(input, size, size, size * 4, 4, size);
    const alpha = (x, y) => output[(y * size + x) * 4 + 3];
    assert.equal(alpha(0, 0), 0);
    assert.equal(alpha(63, 63), 0);
    assert.equal(alpha(32, 0), 255);
    assert.equal(alpha(0, 32), 255);
    assert.equal(alpha(32, 32), 255);
    assert.equal(alpha(8, 8), 255, 'A squircle keeps more corner area than a circle');
    assert.ok(output.some((value, i) => i % 4 === 3 && value > 0 && value < 255));
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            assert.equal(alpha(x, y), alpha(size - 1 - x, y));
            assert.equal(alpha(x, y), alpha(y, x));
        }
    }
    assert.ok(input.every(value => value === 255), 'Source pixels remain unchanged');
});

test('RGBA masking preserves source transparency and RGB colors', () => {
    const input = new Uint8Array(8 * 8 * 4);
    for (let i = 0; i < input.length; i += 4)
        input.set([10, 20, 30, i === 4 * (4 * 8 + 4) ? 0 : 123], i);
    const output = maskIcon(input, 8, 8, 32, 4, 8);
    assert.deepEqual([...output.slice(4 * (4 * 8 + 4), 4 * (4 * 8 + 4) + 4)], [10, 20, 30, 0]);
    assert.deepEqual([...output.slice(4 * (4 * 8 + 3), 4 * (4 * 8 + 3) + 4)], [10, 20, 30, 123]);
    assert.ok(output.every((value, i) => i % 4 !== 3 || value <= 123));
});

test('RGB rows honor padding and rectangular images keep transparent square padding', () => {
    const input = new Uint8Array([
        10, 20, 30, 40, 50, 60, 99, 99,
        70, 80, 90, 100, 110, 120,
    ]);
    const output = maskIcon(input, 2, 2, 8, 3, 4);
    const pixel = (x, y) => [...output.slice((y * 4 + x) * 4, (y * 4 + x) * 4 + 4)];
    assert.deepEqual(pixel(1, 1), [10, 20, 30, 255]);
    assert.deepEqual(pixel(2, 2), [100, 110, 120, 255]);
    assert.deepEqual(pixel(0, 1), [0, 0, 0, 0]);
    const wide = maskIcon(new Uint8Array(4 * 2 * 3).fill(100), 4, 2, 12, 3, 4);
    assert.ok(wide.slice(0, 16).every(value => value === 0));
    assert.ok(wide.slice(48).every(value => value === 0));
});
