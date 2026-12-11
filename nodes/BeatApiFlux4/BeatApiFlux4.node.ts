import crypto from 'node:crypto';
import type { IDataObject, IExecuteFunctions, INodeExecutionData, INodeType, INodeTypeDescription } from 'n8n-workflow';

export class BeatApiFlux4 implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'BeatAPI Flux 4',
    name: 'n8nnodesflux4',
    icon: 'file:beatapi.svg',
    group: ['transform'],
    version: 1,
    subtitle: '={{$parameter["operation"]}}',
    description: "Flux 4 watchlist integration running today on BeatAPI live FLUX 3.1 Image (Fast $0.015 / Quality $0.03, 1K–4K, up to 10 free reference images).",
    defaults: { name: 'BeatAPI Flux 4' },
    inputs: ['main'],
    outputs: ['main'],
    credentials: [{ name: 'beatApiApi', required: true }],
    properties: [
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        noDataExpression: true,
        options: [
          { name: 'Generate / Edit Image', value: 'generate', action: 'Generate or edit image with Flux 4' },
          { name: 'Get Task Result', value: 'getTask', action: 'Get BeatAPI task result' },
        ],
        default: 'generate',
      },
      {
        displayName: 'Model ID',
        name: 'model',
        type: 'string',
        default: "flux-3.1-image",
        displayOptions: { hide: { operation: ['getTask'] } },
        description: 'Live BeatAPI model ID (supported: flux-3.1-image; override when next-gen ships).',
      },
      {
        displayName: 'Prompt',
        name: 'prompt',
        type: 'string',
        typeOptions: { rows: 4 },
        default: '',
        required: true,
        displayOptions: { hide: { operation: ['getTask'] } },
      },
      {
        displayName: 'Resolution',
        name: 'resolution',
        type: 'options',
        options: [{"name":"1K","value":"1K"},{"name":"2K","value":"2K"},{"name":"4K","value":"4K"}],
        default: "1K",
        displayOptions: { hide: { operation: ['getTask'] } },
      },
      {
        displayName: 'Aspect Ratio',
        name: 'aspectRatio',
        type: 'options',
        options: [{"name":"21:9","value":"21:9"},{"name":"2:1","value":"2:1"},{"name":"16:9","value":"16:9"},{"name":"3:2","value":"3:2"},{"name":"7:5","value":"7:5"},{"name":"4:3","value":"4:3"},{"name":"5:4","value":"5:4"},{"name":"1:1","value":"1:1"},{"name":"4:5","value":"4:5"},{"name":"3:4","value":"3:4"},{"name":"5:7","value":"5:7"},{"name":"2:3","value":"2:3"},{"name":"9:16","value":"9:16"},{"name":"1:2","value":"1:2"}],
        default: "1:1",
        displayOptions: { hide: { operation: ['getTask'] } },
      },
      {
        displayName: 'Reference Image URLs (Comma-Separated)',
        name: 'imageUrls',
        type: 'string',
        default: '',
        displayOptions: { show: { operation: ['generate'] } },
      },
      {
        displayName: 'Quality Mode',
        name: 'quality',
        type: 'options',
        options: [{"name":"quality","value":"quality"},{"name":"fast","value":"fast"}],
        default: "quality",
        displayOptions: { show: { operation: ['generate'] } },
      },
      {
        displayName: 'Output Format',
        name: 'outputFormat',
        type: 'options',
        options: [{"name":"JPEG","value":"jpeg"},{"name":"PNG","value":"png"}],
        default: "jpeg",
        displayOptions: { show: { operation: ['generate'] } },
      },
      
      {
        displayName: 'Task ID',
        name: 'taskId',
        type: 'string',
        default: '',
        required: true,
        displayOptions: { show: { operation: ['getTask'] } },
      },
      {
        displayName: 'Wait Until Completed',
        name: 'waitUntilDone',
        type: 'boolean',
        default: true,
      },
    ],
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    const out: INodeExecutionData[] = [];
    const creds = await this.getCredentials('beatApiApi');
    const baseUrl = String(creds.baseUrl || 'https://api.beatapi.io').replace(/\/+$/, '');

    for (let i = 0; i < items.length; i++) {
      const op = this.getNodeParameter('operation', i) as string;
      const wait = this.getNodeParameter('waitUntilDone', i) as boolean;

      let taskId: string;
      let latest: IDataObject;

      if (op === 'getTask') {
        taskId = this.getNodeParameter('taskId', i) as string;
        const res = (await this.helpers.httpRequestWithAuthentication.call(this, 'beatApiApi', {
          method: 'GET',
          url: `${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}`,
          json: true,
        })) as IDataObject;
        latest = (res.data as IDataObject) ?? res;
      } else {
        const body: IDataObject = {
          model: this.getNodeParameter('model', i) as string,
          prompt: this.getNodeParameter('prompt', i) as string,
          resolution: this.getNodeParameter('resolution', i) as string,
          aspect_ratio: this.getNodeParameter('aspectRatio', i) as string,
        };
        const rawImgs = (this.getNodeParameter('imageUrls', i) as string).trim();
        if (rawImgs) {
          body.images = rawImgs.split(',').map((u) => u.trim()).filter(Boolean);
        }
        body.quality = this.getNodeParameter('quality', i) as string;
        body.output_format = this.getNodeParameter('outputFormat', i) as string;
        if (body.output_format === 'gif') {
          delete body.resolution;
          delete body.aspect_ratio;
          delete body.images;
        }
        

        const created = (await this.helpers.httpRequestWithAuthentication.call(this, 'beatApiApi', {
          method: 'POST',
          url: `${baseUrl}/v1/images/tasks`,
          headers: { 'Idempotency-Key': crypto.randomUUID() },
          body,
          json: true,
        })) as IDataObject;
        latest = (created.data as IDataObject) ?? created;
        taskId = String(latest.id);
      }

      if (wait) {
        const deadline = Date.now() + 600_000;
        while (
          latest.status !== 'succeeded' &&
          latest.status !== 'failed' &&
          latest.status !== 'canceled' &&
          Date.now() < deadline
        ) {
          const waitSec = Math.max(4, Math.min(15, Number(latest.poll_after_seconds) || 6));
          await new Promise((r) => setTimeout(r, waitSec * 1000));
          const polled = (await this.helpers.httpRequestWithAuthentication.call(this, 'beatApiApi', {
            method: 'GET',
            url: `${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}`,
            json: true,
          })) as IDataObject;
          latest = (polled.data as IDataObject) ?? polled;
        }
      }

      out.push({ json: latest, pairedItem: { item: i } });
    }

    return [out];
  }
}
