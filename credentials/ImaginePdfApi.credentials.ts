import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class ImaginePdfApi implements ICredentialType {
	name = 'imaginePdfApi';

	displayName = 'ImaginePDF API';

	icon: Icon = {
		light: 'file:../nodes/ImaginePdf/imaginePdf.svg',
		dark: 'file:../nodes/ImaginePdf/imaginePdf.dark.svg',
	};

	documentationUrl = 'https://docs.imaginepdf.com/api/authentication';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'Create a key in the ImaginePDF dashboard under Settings → API Keys. It starts with pc_live_.',
		},
	];

	// Inject the workspace API key on every authenticated request. The workspace
	// is resolved server-side from the key.
	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				'X-API-Key': '={{$credentials.apiKey}}',
			},
		},
	};

	// Cheap, free, auth-required endpoint — validates the key on save.
	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://api.imaginepdf.com/api/v1',
			url: '/designs',
			qs: { limit: 1 },
		},
	};
}
