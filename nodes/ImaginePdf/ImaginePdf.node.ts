import {
	NodeApiError,
	NodeConnectionTypes,
	type IDataObject,
	type IExecuteFunctions,
	type ILoadOptionsFunctions,
	type INodeExecutionData,
	type INodePropertyOptions,
	type INodeType,
	type INodeTypeDescription,
	type JsonObject,
} from 'n8n-workflow';

const BASE_URL = 'https://api.imaginepdf.com/api/v1';

/**
 * Map an ImaginePDF API error code to friendlier copy. n8n surfaces a
 * NodeApiError's message directly, so a clear message here is what the user sees.
 * Unmapped codes fall back to the server's own error.message.
 */
const ERROR_MESSAGES: Record<string, string> = {
	INVALID_API_KEY:
		'Your ImaginePDF API key is invalid. Re-check it in Settings → API Keys.',
	API_KEY_EXPIRED:
		'Your ImaginePDF API key has expired. Create a new key in Settings → API Keys.',
	INSUFFICIENT_CREDITS:
		'Your ImaginePDF workspace is out of credits. Add credits and try again.',
	DESIGN_NOT_FOUND: 'That design no longer exists in your ImaginePDF workspace.',
	VALIDATION_ERROR: 'ImaginePDF rejected the request. Check your design and field values.',
};

function friendlyMessage(body: IDataObject | undefined): string {
	const error = (body?.error ?? {}) as IDataObject;
	const code = String(error.code ?? '');
	return ERROR_MESSAGES[code] ?? String(error.message ?? 'Request to ImaginePDF failed');
}

export class ImaginePdf implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'ImaginePDF',
		name: 'imaginePdf',
		icon: { light: 'file:imaginePdf.svg', dark: 'file:imaginePdf.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"]}}',
		description: 'Generate PDFs from your ImaginePDF designs',
		defaults: { name: 'ImaginePDF' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [{ name: 'imaginePdfApi', required: true }],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'generate',
				options: [
					{
						name: 'Generate PDF',
						value: 'generate',
						action: 'Generate a PDF',
						description: 'Render a PDF from a design (costs 1 credit)',
					},
				],
			},
			{
				displayName: 'Design Name or ID',
				name: 'designId',
				type: 'options',
				required: true,
				default: '',
				typeOptions: { loadOptionsMethod: 'getDesigns' },
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
			},
			{
				displayName: 'Field Values',
				name: 'fieldValues',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true },
				placeholder: 'Add Field',
				default: {},
				description:
					'Map each design field to a value, keyed by the variable name bound in the design (for example recipient_name). For image fields, pass an uploads or assets reference rather than raw image data.',
				options: [
					{
						name: 'field',
						displayName: 'Field',
						values: [
							{
								displayName: 'Field (Variable Name)',
								name: 'key',
								type: 'string',
								default: '',
							},
							{
								displayName: 'Value',
								name: 'value',
								type: 'string',
								default: '',
							},
						],
					},
				],
			},
			{
				displayName: 'Put Output File in Field',
				name: 'binaryPropertyName',
				type: 'string',
				default: 'data',
				required: true,
				description: 'Name of the output binary field to store the generated PDF in',
			},
		],
	};

	methods = {
		loadOptions: {
			async getDesigns(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const res = (await this.helpers.httpRequestWithAuthentication.call(
					this,
					'imaginePdfApi',
					{
						method: 'GET',
						baseURL: BASE_URL,
						url: '/designs',
						qs: { limit: 100 },
						json: true,
					},
				)) as IDataObject;
				const items = ((res?.data as IDataObject)?.items ?? []) as IDataObject[];
				return items.map((d) => ({
					name: String(d.name ?? d.designId),
					value: String(d.designId),
				}));
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const out: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const designId = this.getNodeParameter('designId', i) as string;
				const binaryProp = this.getNodeParameter('binaryPropertyName', i) as string;
				const rows = this.getNodeParameter('fieldValues.field', i, []) as IDataObject[];

				const data: IDataObject = {};
				for (const r of rows) {
					if (r.key) data[String(r.key)] = r.value;
				}

				// 1) Generate the PDF (envelope response).
				const res = (await this.helpers.httpRequestWithAuthentication.call(
					this,
					'imaginePdfApi',
					{
						method: 'POST',
						baseURL: BASE_URL,
						url: `/designs/${encodeURIComponent(designId)}/generate`,
						body: { data },
						json: true,
					},
				)) as IDataObject;

				if (res?.status === 'error') {
					throw new NodeApiError(this.getNode(), res as unknown as JsonObject, {
						message: friendlyMessage(res),
						itemIndex: i,
					});
				}

				const result = (res?.data ?? {}) as IDataObject;
				const downloadUrl = String(result.downloadUrl ?? '');
				const filename = String(result.filename ?? 'document.pdf');

				// 2) Download the presigned PDF as binary (no API key needed) and attach it.
				const pdf = (await this.helpers.httpRequest({
					method: 'GET',
					url: downloadUrl,
					encoding: 'arraybuffer',
					returnFullResponse: false,
				})) as ArrayBuffer;

				const binary = await this.helpers.prepareBinaryData(
					Buffer.from(pdf),
					filename,
					'application/pdf',
				);

				out.push({
					json: {
						downloadUrl,
						filename,
						expiresIn: result.expiresIn,
						status: result.status,
					},
					binary: { [binaryProp]: binary },
					pairedItem: { item: i },
				});
			} catch (error) {
				if (this.continueOnFail()) {
					out.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}
				// Map a thrown HTTP error's response body to friendlier copy where possible,
				// then surface it as a NodeApiError tied to this item.
				const body = (error as { response?: { body?: IDataObject } })?.response?.body;
				const message = body ? friendlyMessage(body) : (error as Error).message;
				throw new NodeApiError(this.getNode(), (body ?? error) as JsonObject, {
					message,
					itemIndex: i,
				});
			}
		}

		return [out];
	}
}
