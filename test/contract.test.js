'use strict';
// The node against contract.json, the checked copy of what it uses from
// Motorbay's API contract (scripts/sync-contract.mjs writes it from the
// API's public OpenAPI document). When the API adds an include part
// or a severity, or changes the batch limit, a refreshed contract.json
// makes these fail until the node follows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const contract = JSON.parse(fs.readFileSync(path.join(ROOT, 'contract.json'), 'utf8'));
const shared = require('../dist/nodes/Motorbay/shared.js');

const sorted = (a) => [...a].sort();

test('contract: contract.json names its source and the endpoints the node uses', () => {
	assert.equal(contract.source, 'https://api.motorbay.app/openapi/v1.json');
	assert.match(contract.sourceSha256, /^[0-9a-f]{64}$/);
	assert.deepEqual(contract.paths, [
		'GET /v1/vehicles/lookup/{plateOrVin}',
		'GET /v1/vehicles/plate/{plate}/check',
		'GET /v1/vehicles/vin/{vin}/check',
		'POST /v1/vehicles/plates',
		'GET /v1/usage',
	]);
});

test('contract: every API path in the node and its credential is in contract.json', () => {
	const known = new Set(contract.paths.map((p) => p.split(' ')[1].replace(/\{[^}]+\}/g, '{}')));
	const files = ['nodes/Motorbay/Motorbay.node.ts', 'credentials/MotorbayApi.credentials.ts'];
	let seen = 0;
	for (const file of files) {
		const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
		for (const [, literal] of src.matchAll(/['"`](\/v1\/[^'"`]*)['"`]/g)) {
			// ${kind} is plate or vin, any other ${...} is a path parameter.
			const variants = literal.includes('${kind}')
				? ['plate', 'vin'].map((k) => literal.replace('${kind}', k))
				: [literal];
			for (const v of variants) {
				const shape = v.replace(/\$\{[^}]+\}/g, '{}');
				assert.ok(known.has(shape), `${file} calls ${v}, which contract.json does not list`);
				seen++;
			}
		}
	}
	assert.equal(seen, 5, 'expected the lookup, both checks, the batch and /v1/usage');
});

test('contract: Include offers exactly the lookup include parts', () => {
	assert.deepEqual(sorted(shared.INCLUDE.map((o) => o.value)), sorted(contract.lookupInclude));
});

test('contract: the check summary knows every severity', () => {
	assert.deepEqual(sorted(shared.SEVERITY_ORDER), sorted(contract.checkSeverities));
});

test('contract: many plates takes the API batch limit', () => {
	assert.equal(shared.MAX_PLATES, contract.maxPlates);
});

test('contract: the User-Agent carries the package version', () => {
	const { version } = require('../package.json');
	assert.equal(shared.VERSION, version);
	assert.equal(shared.USER_AGENT, `motorbay-n8n/${version}`);
});
