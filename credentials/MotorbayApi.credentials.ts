import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

// A Motorbay API key (mbk_live_...), sent as X-Api-Key on every request. n8n
// keeps it in its credential store and never in the workflow. The test
// asks GET /v1/usage, which costs no lookup.
export class MotorbayApi implements ICredentialType {
	name = 'motorbayApi';

	displayName = 'Motorbay API';

	// Dark: the website's dark-theme brand blue (#60A5FA).
	icon: Icon = { light: 'file:motorbay.svg', dark: 'file:motorbay.dark.svg' };

	documentationUrl = 'https://github.com/motorbay-app/n8n-nodes-motorbay?tab=readme-ov-file#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description:
				'Your Motorbay API key. Create one in the Motorbay console at https://app.motorbay.app under API keys. Production keys start with mbk_live_.',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			// Hidden: nobody types an http:// address the key would go to in
			// clear. The node also refuses one (shared.ts, baseUrlOf).
			type: 'hidden',
			default: 'https://api.motorbay.app',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				'X-Api-Key': '={{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl}}',
			url: '/v1/usage',
		},
	};
}
