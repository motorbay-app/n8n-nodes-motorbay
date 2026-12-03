#!/usr/bin/env node
// Writes contract.json: the parts of the Motorbay API contract this node
// depends on, copied from the API's public OpenAPI document
// (https://api.motorbay.app/openapi/v1.json). test/contract.test.js holds
// the node to this copy. After the API changes, download the document,
// refresh contract.json from it and commit both:
//   curl -fsS -o /tmp/motorbay-openapi.json https://api.motorbay.app/openapi/v1.json
//   node scripts/sync-contract.mjs /tmp/motorbay-openapi.json [--check]
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const TARGET = fileURLToPath(new URL('../contract.json', import.meta.url));

// Every endpoint the node and its credential call.
const USED = [
	['get', '/v1/vehicles/lookup/{plateOrVin}'],
	['get', '/v1/vehicles/plate/{plate}/check'],
	['get', '/v1/vehicles/vin/{vin}/check'],
	['post', '/v1/vehicles/plates'],
	['get', '/v1/usage'],
];

export function derive(raw) {
	const doc = JSON.parse(raw);
	for (const [method, path] of USED) {
		if (!doc.paths?.[path]?.[method]) throw new Error(`the contract has no ${method.toUpperCase()} ${path}`);
	}
	const include = doc.paths['/v1/vehicles/lookup/{plateOrVin}'].get.parameters.find((p) => p.name === 'include')
		.schema.items.enum;
	const s = doc.components.schemas;
	// The limit is only in the description ("1 to 500 registration numbers").
	const limit = /^1 to (\d+) registration numbers/.exec(s.BatchPlatesRequest.properties.plates.description);
	if (!limit) throw new Error('BatchPlatesRequest.plates no longer says "1 to N registration numbers"');
	return {
		source: 'https://api.motorbay.app/openapi/v1.json',
		sourceSha256: createHash('sha256').update(raw).digest('hex'),
		paths: USED.map(([method, path]) => `${method.toUpperCase()} ${path}`),
		lookupInclude: include,
		checkSeverities: s.VehicleCheckSeverityResponse.enum,
		maxPlates: Number(limit[1]),
	};
}

export const text = (o) => `${JSON.stringify(o, null, 2)}\n`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const source = process.argv[2];
	if (!source || source.startsWith('--')) {
		console.error('usage: node scripts/sync-contract.mjs PATH/TO/openapi.json [--check]');
		process.exit(2);
	}
	const want = text(derive(readFileSync(source, 'utf8')));
	if (process.argv.includes('--check')) {
		let have = '';
		try {
			have = readFileSync(TARGET, 'utf8');
		} catch {}
		if (have !== want) {
			console.error('contract.json is out of date: run node scripts/sync-contract.mjs PATH');
			process.exit(1);
		}
		console.log('contract.json matches', source);
	} else {
		writeFileSync(TARGET, want);
		console.log('wrote contract.json');
	}
}
