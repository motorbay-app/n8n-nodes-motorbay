// What the Motorbay node shares with its tests: the input rule, the version
// sent as User-Agent and the parts a lookup can include. contract.json in
// the repo root is the checked copy of the API's contract these come from.

export const VERSION = '0.1.0';

export const USER_AGENT = `motorbay-n8n/${VERSION}`;

// What may go into an API path, as in Motorbay's other integrations:
// letters (Æ, Ø and Å too), digits, spaces and hyphens, 1 to 17
// characters after trimming. Anything else is refused before a request is
// made: encodeURIComponent leaves `.` alone, and a `..` segment would be
// resolved to another endpoint.
export const INPUT_SHAPE = /^[A-Za-z0-9ÆØÅæøå -]{1,17}$/;

export const INPUT_MESSAGE =
	'Plate or VIN must be 1 to 17 letters (Æ, Ø and Å too), digits, spaces or hyphens. Nothing was sent to Motorbay.';

// A VIN by the API's rule: exactly 17 characters from A-Z and 0-9 without
// I, O or Q, case ignored. Anything else is a plate.
export const isVin = (s: string): boolean => /^[A-HJ-NPR-Z0-9]{17}$/i.test(s);

// POST /v1/vehicles/plates takes 1 to 500 plates.
export const MAX_PLATES = 500;

export const DEFAULT_BASE_URL = 'https://api.motorbay.app';

export const BASE_URL_MESSAGE = 'The Base URL must start with https://. Nothing was sent to Motorbay.';

// The credential's Base URL without trailing slashes, or null when the key
// would go in clear: https only, and http only to this machine (127.0.0.1
// or localhost, where the tests' fake API runs). None at all is the API's.
export function baseUrlOf(raw: unknown): string | null {
	if (raw === undefined || raw === null || raw === '') return DEFAULT_BASE_URL;
	const text = String(raw).trim();
	let url: URL;
	try {
		url = new URL(text);
	} catch {
		return null;
	}
	const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
	if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
	return text.replace(/\/+$/, '');
}

// The check's severities, most serious first. The summary's
// highestSeverity is the first of these a flag has.
export const SEVERITY_ORDER = ['high', 'medium', 'info'];

// Plates from one text: separated by commas or new lines, trimmed, empty
// ones dropped.
export const platesFrom = (text: string): string[] =>
	text
		.split(/[,\n\r]+/)
		.map((s) => s.trim())
		.filter((s) => s.length > 0);

// The parts GET /v1/vehicles/lookup/{plateOrVin} can add (include=...).
export const INCLUDE: Array<{ name: string; value: string }> = [
	{ name: 'All Parts', value: 'all' },
	{ name: 'Blocking Reasons', value: 'blockingReasons' },
	{ name: 'Calculated Values (Age, Tax Class)', value: 'calculated' },
	{ name: 'Engine', value: 'engine' },
	{ name: 'Environmental Information', value: 'environmentalInformation' },
	{ name: 'Equipment', value: 'equipment' },
	{ name: 'Fuel Types', value: 'fuelTypes' },
	{ name: 'History', value: 'history' },
	{ name: 'Latest Inspection', value: 'inspection' },
	{ name: 'Leasing Periods', value: 'leasingPeriods' },
	{ name: 'Permits', value: 'permits' },
	{ name: 'Secondary Usages', value: 'secondaryUsages' },
	{ name: 'Technical Details', value: 'technicalDetails' },
	{ name: 'Type Approval Data', value: 'type' },
	{ name: 'Used-Vehicle Check (Flags)', value: 'check' },
];

// The API answers errors as problem+json: title, detail, code and, for a
// 400, errors naming each broken rule. One readable line from that.
export const problemText = (status: number, body: unknown): { text: string; code: string } => {
	const p = (body && typeof body === 'object' ? body : {}) as {
		title?: unknown;
		detail?: unknown;
		code?: unknown;
		errors?: unknown;
	};
	const rules =
		p.errors && typeof p.errors === 'object'
			? Object.values(p.errors as Record<string, unknown>)
					.flat()
					.filter((r) => typeof r === 'string')
					.join(' ')
			: '';
	const parts = [p.title, p.detail, rules].filter((s) => typeof s === 'string' && s.length > 0);
	return {
		text: parts.length > 0 ? parts.join(': ') : `Motorbay API answered ${status}`,
		code: typeof p.code === 'string' && p.code.length > 0 ? p.code : `HTTP${status}`,
	};
};
