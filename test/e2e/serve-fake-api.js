'use strict';
// Serves test/fake-api.js on a fixed port for the real-n8n run
// (test/e2e/run.sh) and writes every request it saw, one JSON line each,
// to the file named by REQUESTS_OUT.
//   PORT=5690 REQUESTS_OUT=/tmp/requests.jsonl node test/e2e/serve-fake-api.js
const fs = require('node:fs');
const http = require('node:http');
const { startFakeApi } = require('../fake-api');

const PORT = Number(process.env.PORT || 5690);
const OUT = process.env.REQUESTS_OUT;

(async () => {
	const api = await startFakeApi();
	// Forward a fixed port to the fake API's random one, so n8n in a
	// container on the host network can reach it at a known address.
	const target = new URL(api.url);
	const proxy = http.createServer((req, res) => {
		const up = http.request(
			{ host: target.hostname, port: target.port, method: req.method, path: req.url, headers: req.headers },
			(r) => {
				res.writeHead(r.statusCode, r.headers);
				r.pipe(res);
				r.on('end', () => {
					if (OUT) fs.writeFileSync(OUT, api.requests.map((x) => JSON.stringify(x)).join('\n') + '\n');
				});
			},
		);
		req.pipe(up);
	});
	proxy.listen(PORT, '127.0.0.1', () => {
		// An empty file first: a run that sends nothing is then read as
		// zero requests, not as a missing file.
		if (OUT) fs.writeFileSync(OUT, '');
		console.log(`fake API on http://127.0.0.1:${PORT}`);
	});
	const stop = () => proxy.close(() => api.close().then(() => process.exit(0)));
	process.on('SIGTERM', stop);
	process.on('SIGINT', stop);
})();
