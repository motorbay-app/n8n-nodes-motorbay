'use strict';
// What npm puts in the package (`npm pack --dry-run`, nothing written):
// the built node and credential, without the TypeScript build cache that
// `n8n-node build` leaves in dist/. Run with `npm test` (builds dist first).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');

const ROOT = join(__dirname, '..');

test('the package holds the built node without tsconfig.tsbuildinfo', () => {
	const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: ROOT, encoding: 'utf8' });
	// npm 10 (Node 22, CI) prints a list, npm 11 and later an object keyed by the package name.
	const parsed = JSON.parse(out);
	const [pack] = Array.isArray(parsed) ? parsed : Object.values(parsed);
	const files = pack.files.map((f) => f.path).sort();
	assert.deepEqual(files.filter((f) => f.endsWith('.tsbuildinfo')), []);
	for (const want of [
		'LICENSE',
		'README.md',
		'package.json',
		'dist/package.json',
		'dist/nodes/Motorbay/Motorbay.node.js',
		'dist/nodes/Motorbay/shared.js',
		'dist/credentials/MotorbayApi.credentials.js',
	]) {
		assert.ok(files.includes(want), `${want} is in the package`);
	}
	assert.deepEqual(files.filter((f) => !f.startsWith('dist/') && !['LICENSE', 'README.md', 'package.json'].includes(f)), []);
});
