import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import {
	BASE_URL_MESSAGE,
	INCLUDE,
	INPUT_MESSAGE,
	INPUT_SHAPE,
	MAX_PLATES,
	SEVERITY_ORDER,
	USER_AGENT,
	baseUrlOf,
	isVin,
	platesFrom,
	problemText,
} from './shared';

type Answer = { statusCode: number; body: unknown };

// One request to the Motorbay API with the credential's key. HTTP errors
// come back as answers, so the API's own problem text can be shown. A Base
// URL that would send the key in clear is refused before the request.
async function call(
	ctx: IExecuteFunctions,
	method: IHttpRequestMethods,
	url: string,
	extra: Partial<IHttpRequestOptions> = {},
): Promise<Answer> {
	const { baseUrl } = await ctx.getCredentials<{ baseUrl: string }>('motorbayApi');
	const baseURL = baseUrlOf(baseUrl);
	if (baseURL === null) throw new NodeOperationError(ctx.getNode(), BASE_URL_MESSAGE);
	const res = (await ctx.helpers.httpRequestWithAuthentication.call(ctx, 'motorbayApi', {
		method,
		baseURL,
		url,
		json: true,
		headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
		...extra,
	})) as Answer;
	return res;
}

// A non-2xx answer as an n8n error: "[status] title: detail" as the
// message, the API's code and request id as the description. The code
// stays out of the message because n8n replaces any message containing
// ENOTFOUND with a DNS hint, and "VehicleNotFound" contains it.
function apiError(ctx: IExecuteFunctions, res: Answer, itemIndex: number): NodeApiError {
	const { text, code } = problemText(res.statusCode, res.body);
	const body = res.body && typeof res.body === 'object' ? (res.body as JsonObject) : {};
	const requestId = typeof body.requestId === 'string' ? `, request id ${body.requestId}` : '';
	const e = new NodeApiError(ctx.getNode(), { status: res.statusCode }, {
		message: `[${res.statusCode}] ${text}`,
		description: `Motorbay code ${code}${requestId}`,
		httpCode: String(res.statusCode),
		itemIndex,
	});
	(e as NodeApiError & { motorbayCode: string; motorbayStatus: number }).motorbayCode = code;
	(e as NodeApiError & { motorbayCode: string; motorbayStatus: number }).motorbayStatus = res.statusCode;
	return e;
}

// The plate or VIN, trimmed, or a refusal before any request.
function plateOrVinOf(ctx: IExecuteFunctions, i: number): string {
	const value = String(ctx.getNodeParameter('plateOrVin', i, '')).trim();
	if (!INPUT_SHAPE.test(value)) {
		const e = new NodeOperationError(ctx.getNode(), INPUT_MESSAGE, { itemIndex: i });
		(e as NodeOperationError & { motorbayCode: string }).motorbayCode = 'InputRefused';
		throw e;
	}
	return value;
}

// The check answer plus a summary a filter can use without code.
function withSummary(body: IDataObject): IDataObject {
	const flags = Array.isArray(body.flags) ? (body.flags as IDataObject[]) : [];
	const severities = flags.map((f) => String(f.severity ?? ''));
	const highest =
		SEVERITY_ORDER.find((s) => severities.includes(s)) ??
		severities.find((s) => s.length > 0) ??
		'none';
	return {
		...body,
		flagCount: flags.length,
		flagCodes: flags.map((f) => String(f.code ?? '')),
		highestSeverity: highest,
	};
}

export class Motorbay implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Motorbay',
		name: 'motorbay',
		icon: { light: 'file:motorbay.svg', dark: 'file:motorbay.dark.svg' },
		group: ['transform'],
		version: [1],
		subtitle: '={{$parameter["operation"]}}',
		description: 'Look up Danish vehicles by plate or VIN with the Motorbay API',
		defaults: {
			name: 'Motorbay',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'motorbayApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Check',
						value: 'check',
						description: 'Check a vehicle for flags such as total loss, scrapped or active leasing',
						action: 'Check a vehicle',
					},
					{
						name: 'Get',
						value: 'get',
						description: 'Get a vehicle by plate or VIN',
						action: 'Get a vehicle',
					},
					{
						name: 'Get Many by Plates',
						value: 'getManyByPlates',
						description: 'Look up to 500 plates at once, one item per plate, found or not',
						action: 'Get many vehicles by plates',
					},
				],
				default: 'get',
			},
			{
				displayName: 'Plate or VIN',
				name: 'plateOrVin',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'AB12345',
				description:
					'A Danish registration number such as AB12345 (case, spaces and hyphens are ignored) or a 17-character VIN',
				displayOptions: { show: { operation: ['get', 'check'] } },
			},
			{
				displayName: 'Include',
				name: 'include',
				type: 'multiOptions',
				default: [],
				options: INCLUDE,
				description:
					'Extra parts of the vehicle to add to the result. Each lookup counts as one request on your Motorbay plan, with or without parts.',
				displayOptions: { show: { operation: ['get'] } },
			},
			{
				displayName: 'Plates',
				name: 'plates',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'AB12345, CD67890',
				description: `Danish registration numbers, separated by commas or new lines, up to ${MAX_PLATES}`,
				displayOptions: { show: { operation: ['getManyByPlates'] } },
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const out: INodeExecutionData[] = [];
		for (let i = 0; i < items.length; i++) {
			try {
				const operation = this.getNodeParameter('operation', i) as string;
				if (operation === 'get') {
					const value = plateOrVinOf(this, i);
					const include = (this.getNodeParameter('include', i, []) as string[]) ?? [];
					const res = await call(this, 'GET', `/v1/vehicles/lookup/${encodeURIComponent(value)}`, {
						qs: include.length > 0 ? { include: include.join(',') } : {},
					});
					if (res.statusCode < 200 || res.statusCode > 299) throw apiError(this, res, i);
					out.push({ json: res.body as IDataObject, pairedItem: { item: i } });
				} else if (operation === 'check') {
					const value = plateOrVinOf(this, i);
					const kind = isVin(value) ? 'vin' : 'plate';
					const res = await call(this, 'GET', `/v1/vehicles/${kind}/${encodeURIComponent(value)}/check`);
					if (res.statusCode < 200 || res.statusCode > 299) throw apiError(this, res, i);
					out.push({ json: withSummary(res.body as IDataObject), pairedItem: { item: i } });
				} else if (operation === 'getManyByPlates') {
					const plates = platesFrom(String(this.getNodeParameter('plates', i, '')));
					if (plates.length < 1 || plates.length > MAX_PLATES) {
						throw new NodeOperationError(
							this.getNode(),
							`Give 1 to ${MAX_PLATES} plates, separated by commas or new lines (got ${plates.length}). Nothing was sent to Motorbay.`,
							{ itemIndex: i },
						);
					}
					const res = await call(this, 'POST', '/v1/vehicles/plates', { body: { plates } });
					if (res.statusCode < 200 || res.statusCode > 299) throw apiError(this, res, i);
					const results = ((res.body as IDataObject)?.results ?? []) as IDataObject[];
					for (const r of results) out.push({ json: r, pairedItem: { item: i } });
				} else {
					throw new NodeOperationError(this.getNode(), `Unknown operation "${operation}"`, { itemIndex: i });
				}
			} catch (error) {
				if (this.continueOnFail()) {
					const e = error as Error & { motorbayCode?: string; motorbayStatus?: number };
					out.push({
						json: { error: e.message, code: e.motorbayCode ?? null, status: e.motorbayStatus ?? null },
						pairedItem: { item: i },
					});
					continue;
				}
				// Our own n8n errors go up as they are, anything else is wrapped.
				const nodeError =
					error instanceof NodeApiError || error instanceof NodeOperationError
						? error
						: new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
				throw nodeError;
			}
		}
		return [out];
	}
}
