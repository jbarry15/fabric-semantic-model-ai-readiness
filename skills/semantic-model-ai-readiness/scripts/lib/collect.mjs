import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { decodeParts, normalizeModel } from './model.mjs';

const FABRIC = 'https://api.fabric.microsoft.com';
const POWERBI = 'https://api.powerbi.com';
const RESOURCES = { [FABRIC]: FABRIC, [POWERBI]: 'https://analysis.windows.net/powerbi/api' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function uuid(value, label) {
  if (!UUID.test(value ?? '')) throw new Error(`${label} must be a UUID.`);
  return value;
}

export class CollectionError extends Error {
  constructor(message) { super(message); this.name = 'CollectionError'; }
}

export function azureTokenProvider(tenant, execute = execFileSync) {
  tenant = uuid(tenant, 'Tenant').toLowerCase();
  const cache = new Map();
  return async origin => {
    const resource = RESOURCES[origin];
    if (!resource) throw new CollectionError('Unsupported token audience.');
    const cached = cache.get(origin);
    if (cached && cached.expires > Date.now() + 120_000) return cached.token;
    const args = ['account', 'get-access-token', '--tenant', tenant, '--resource', resource, '--output', 'json'];
    let output;
    try {
      // On Windows az is a .cmd. Arguments are fixed strings plus the UUID validated above.
      output = process.platform === 'win32'
        ? execute(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `az ${args.join(' ')}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 })
        : execute('az', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });
    } catch {
      throw new CollectionError('Azure CLI authentication failed. Confirm Azure CLI is installed and sign in to the approved tenant with az login --tenant <tenant-id>. CLI output was withheld to protect credentials.');
    }
    let value;
    try { value = JSON.parse(output); } catch { throw new CollectionError('Azure CLI returned invalid token metadata; no token was logged.'); }
    if (value.tenant?.toLowerCase() !== tenant.toLowerCase() || typeof value.accessToken !== 'string' || !value.accessToken) {
      throw new CollectionError('Azure CLI token is missing or belongs to a different tenant.');
    }
    const expires = value.expires_on ? Number(value.expires_on) * 1000 : Date.parse(value.expiresOn);
    if (!Number.isFinite(expires) || expires <= Date.now()) throw new CollectionError('Azure CLI token expiry is invalid or expired.');
    cache.set(origin, { token: value.accessToken, expires });
    return value.accessToken;
  };
}

function allowedUrl(value) {
  const url = new URL(value);
  if (!Object.hasOwn(RESOURCES, url.origin) || url.username || url.password || url.hash
    || (url.origin === FABRIC && !url.pathname.startsWith('/v1/'))
    || (url.origin === POWERBI && !url.pathname.startsWith('/v1.0/myorg/'))) {
    throw new CollectionError('Rejected API URL outside approved Microsoft public-cloud endpoints.');
  }
  return url;
}

function definitionPollingUrl(value) {
  let url;
  try { url = new URL(value); } catch {
    throw new CollectionError('Definition operation returned an unexpected polling location.');
  }
  const trustedHost = url.origin === FABRIC || /^wabi-[a-z0-9-]+\.analysis\.windows\.net$/.test(url.hostname);
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !trustedHost) {
    throw new CollectionError('Rejected API URL outside approved Microsoft public-cloud endpoints.');
  }
  const match = /^\/v1\/operations\/([^/]+)$/.exec(url.pathname);
  if (!match || !UUID.test(match[1]) || url.search || url.hash) {
    throw new CollectionError('Definition operation returned an unexpected polling location.');
  }
  // Only extract the operation ID; never send a token to the regional Location host.
  return new URL(`${FABRIC}/v1/operations/${match[1]}`);
}

export function retryDelay(value, attempt, now = Date.now()) {
  if (value && /^\d+$/.test(value)) return Number(value) * 1000;
  const date = value ? Date.parse(value) : NaN;
  return Number.isFinite(date) ? Math.max(0, date - now) : 1000 * 2 ** attempt;
}

export class ApiClient {
  constructor({ token, fetchImpl = fetch, wait = sleep, timeoutMs = 600_000, now = Date.now }) {
    this.token = token;
    this.fetchImpl = fetchImpl;
    this.wait = wait;
    this.timeoutMs = timeoutMs;
    this.now = now;
  }

  async request(method, value, body, deadline = this.now() + this.timeoutMs) {
    const url = allowedUrl(value);
    if (!['GET', 'POST'].includes(method)
      || (method === 'POST' && !(/^\/v1\/workspaces\/[^/]+\/(?:semanticModels|reports)\/[^/]+\/getDefinition$/.test(url.pathname)
        || url.pathname === '/v1.0/myorg/admin/workspaces/getInfo'))) {
      throw new CollectionError('Only approved metadata-read operations are supported.');
    }
    for (let attempt = 0; attempt < 4; attempt++) {
      if (this.now() >= deadline) throw new CollectionError('Metadata request deadline exceeded.');
      const token = await this.token(url.origin);
      let response;
      try {
        response = await this.fetchImpl(url.href, {
          method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : undefined, redirect: 'manual',
          signal: AbortSignal.timeout(Math.max(1, Math.min(60_000, deadline - this.now()))),
        });
      } catch {
        throw new CollectionError('Metadata network request failed or timed out; no raw response was logged.');
      }
      if ([429, 503].includes(response.status) && attempt < 3) {
        await response.body?.cancel();
        const delay = retryDelay(response.headers.get('Retry-After'), attempt, this.now());
        if (this.now() + delay >= deadline) throw new CollectionError(`HTTP ${response.status}: retry delay exceeds collection deadline.`);
        await this.wait(delay);
        continue;
      }
      if (!response.ok) {
        throw new CollectionError(`HTTP ${response.status} during metadata collection. Check permissions, tenant policy and item support. Raw service details were withheld.`);
      }
      let data;
      try {
        const text = await response.text();
        data = response.status === 202 && !text.trim() ? {} : JSON.parse(text);
      } catch { throw new CollectionError('Metadata API returned invalid JSON.'); }
      return { data, response };
    }
    throw new CollectionError('Metadata retry limit exceeded.');
  }

  async list(value) {
    const initial = allowedUrl(value);
    let next = initial.href;
    const seen = new Set();
    const rows = [];
    while (next) {
      if (seen.has(next) || seen.size >= 10_000) throw new CollectionError('Invalid or excessive API pagination.');
      seen.add(next);
      const { data } = await this.request('GET', next);
      if (!Array.isArray(data.value)) throw new CollectionError('List API returned no value array; inventory is incomplete.');
      rows.push(...data.value);
      if (data.continuationToken) {
        const url = new URL(initial.href);
        url.searchParams.set('continuationToken', data.continuationToken);
        next = url.href;
      } else if (data.continuationUri || data['@odata.nextLink']) {
        const url = allowedUrl(data.continuationUri || data['@odata.nextLink']);
        if (url.origin !== initial.origin || url.pathname !== initial.pathname) throw new CollectionError('Pagination changed the approved collection scope.');
        next = url.href;
      } else next = null;
    }
    return rows;
  }

  async definition(workspaceId, modelId) {
    uuid(workspaceId, 'Workspace'); uuid(modelId, 'Model');
    return this.itemDefinition(`${FABRIC}/v1/workspaces/${workspaceId}/semanticModels/${modelId}/getDefinition?format=TMSL`);
  }

  async reportDefinition(workspaceId, reportId) {
    uuid(workspaceId, 'Workspace'); uuid(reportId, 'Report');
    return this.itemDefinition(`${FABRIC}/v1/workspaces/${workspaceId}/reports/${reportId}/getDefinition`);
  }

  async itemDefinition(endpoint) {
    const deadline = this.now() + this.timeoutMs;
    let { data, response } = await this.request('POST', endpoint, undefined, deadline);
    if (response.status !== 202) return data;
    const location = response.headers.get('Location');
    if (!location) throw new CollectionError('Definition operation returned no polling location.');
    const url = definitionPollingUrl(location);
    for (let poll = 0; poll < 120; poll++) {
      const delay = retryDelay(response.headers.get('Retry-After') || '2', 0, this.now());
      if (this.now() + delay >= deadline) throw new CollectionError('Definition operation timed out.');
      await this.wait(delay);
      ({ data, response } = await this.request('GET', url.href, undefined, deadline));
      if (data.status === 'Succeeded') return (await this.request('GET', `${url.href}/result`, undefined, deadline)).data;
      if (!['NotStarted', 'Running'].includes(data.status)) throw new CollectionError('Definition operation failed or returned an unsupported status.');
    }
    throw new CollectionError('Definition polling limit exceeded.');
  }
}

export async function collectWorkspaces(client, workspaceIds, modelIds = [], governance = []) {
  if (!workspaceIds.length) throw new CollectionError('Provide an explicit approved workspace scope.');
  if (modelIds.length && workspaceIds.length !== 1) throw new CollectionError('Model filtering requires exactly one workspace.');
  const models = [], errors = [], inventory = [];
  for (const workspaceId of [...new Set(workspaceIds)]) {
    uuid(workspaceId, 'Workspace');
    let items;
    try {
      items = await client.list(`${FABRIC}/v1/workspaces/${workspaceId}/semanticModels`);
    } catch (error) {
      if (!(error instanceof CollectionError)) throw error;
      errors.push({ scope: workspaceId, detail: error.message });
      continue;
    }
    for (const item of items) {
      uuid(item.id, 'Returned model');
      inventory.push({ workspaceId, id: item.id, name: item.displayName ?? item.id,
        selected: !modelIds.length || modelIds.includes(item.id) });
    }
    for (const id of modelIds.filter(id => !items.some(item => item.id === id))) {
      models.push({ id, workspaceId, name: id, captureStatus: 'FAILED', error: 'Requested model was not returned by workspace inventory; check scope/access.', findings: [] });
    }
    for (const item of items.filter(item => !modelIds.length || modelIds.includes(item.id))) {
      const identity = { id: item.id, workspaceId, name: item.displayName ?? item.id,
        source: 'Fabric getDefinition (TMSL)', governance: governance.find(g => g.workspaceId === workspaceId && g.id === item.id) };
      try {
        const parts = decodeParts(await client.definition(workspaceId, item.id));
        models.push(normalizeModel(parts, identity));
      } catch (error) {
        if (!(error instanceof CollectionError) && !(error instanceof Error)) throw error;
        // Parsing and credential-screen failures retain a model-level failure, never a successful fallback.
        models.push({ ...identity, captureStatus: 'FAILED', error: error.message, findings: [] });
      }
    }
  }
  return { models, errors, inventory };
}

export async function collectWorkspaceNames(client, workspaceIds) {
  const workspaces = [];
  for (const workspaceId of [...new Set(workspaceIds)]) {
    uuid(workspaceId, 'Workspace');
    try {
      const { data } = await client.request('GET', `${FABRIC}/v1/workspaces/${workspaceId}`);
      if (typeof data?.id !== 'string' || data.id.toLowerCase() !== workspaceId.toLowerCase()
        || typeof data.displayName !== 'string' || !data.displayName.trim()) {
        throw new CollectionError('Workspace lookup returned a missing name or mismatched workspace ID.');
      }
      workspaces.push({ id: workspaceId, name: data.displayName.trim() });
    } catch (error) {
      if (!(error instanceof CollectionError)) throw error;
      workspaces.push({ id: workspaceId, nameError: error.message });
    }
  }
  return workspaces;
}

export async function collectConfiguredBy(client, models) {
  const results = new Map();
  for (const model of models.filter(item => item.captureStatus !== 'FAILED')) {
    const workspaceId = uuid(model.workspaceId, 'Workspace');
    const modelId = uuid(model.id, 'Model');
    let result;
    try {
      const { data } = await client.request('GET', `${POWERBI}/v1.0/myorg/groups/${workspaceId}/datasets/${modelId}`);
      if (typeof data?.id !== 'string' || data.id.toLowerCase() !== modelId.toLowerCase()) {
        throw new CollectionError('Dataset lookup returned a missing or mismatched model ID.');
      }
      if (data.configuredBy != null && typeof data.configuredBy !== 'string') {
        throw new CollectionError('Dataset lookup returned an invalid configuredBy value.');
      }
      const value = data.configuredBy?.trim();
      result = value
        ? { status: 'captured', value, source: 'Power BI workspace dataset API' }
        : { status: 'not returned', detail: 'The Power BI workspace dataset API did not return configuredBy.' };
    } catch (error) {
      if (!(error instanceof CollectionError)) throw error;
      result = { status: 'unavailable', detail: `Power BI workspace dataset lookup failed: ${error.message}` };
    }
    const adminValue = typeof model.governance?.configuredBy === 'string' ? model.governance.configuredBy.trim() : '';
    if (result.status !== 'captured' && adminValue) {
      result = { status: 'captured', value: adminValue, source: 'Power BI admin discovery', detail: result.detail };
    }
    results.set(model, result);
  }
  return results;
}

export async function discover(client, workspaceIds, allWorkspaces = false) {
  if (allWorkspaces === Boolean(workspaceIds.length)) throw new CollectionError('Choose workspace IDs OR explicit all-workspaces discovery.');
  let ids = [...new Set(workspaceIds)];
  if (allWorkspaces) {
    const { data } = await client.request('GET', `${POWERBI}/v1.0/myorg/admin/workspaces/modified?excludePersonalWorkspaces=true&excludeInActiveWorkspaces=true`);
    if (!Array.isArray(data)) throw new CollectionError('Admin workspace inventory is incomplete.');
    ids = [...new Set(data.map(w => uuid(w.id, 'Returned workspace')))];
  }
  ids.forEach(id => uuid(id, 'Workspace'));
  const models = [], errors = [], workspaces = [];
  for (let start = 0; start < ids.length; start += 100) {
    const batch = ids.slice(start, start + 100);
    try {
      const { data } = await client.request('POST', `${POWERBI}/v1.0/myorg/admin/workspaces/getInfo`, { workspaces: batch });
      uuid(data.id, 'Scan');
      const deadline = client.now() + client.timeoutMs;
      let done = false;
      for (let poll = 0; poll < 120; poll++) {
        const status = (await client.request('GET', `${POWERBI}/v1.0/myorg/admin/workspaces/scanStatus/${data.id}`, undefined, deadline)).data.status;
        if (status === 'Succeeded') { done = true; break; }
        if (!['NotStarted', 'Running'].includes(status)) throw new CollectionError('Admin scan failed or returned an unsupported status.');
        if (client.now() + 2000 >= deadline) throw new CollectionError('Admin scan timed out.');
        await client.wait(2000);
      }
      if (!done) throw new CollectionError('Admin scan polling limit exceeded.');
      const result = (await client.request('GET', `${POWERBI}/v1.0/myorg/admin/workspaces/scanResult/${data.id}`, undefined, deadline)).data;
      if (!Array.isArray(result.workspaces)) throw new CollectionError('Admin scan returned no workspace results.');
      for (const id of batch) {
        if (!result.workspaces.some(w => w.id === id)) errors.push({ scope: id, detail: 'Requested workspace was omitted from the admin scan result.' });
      }
      for (const w of result.workspaces.filter(w => batch.includes(w.id))) {
        workspaces.push({ id: w.id, name: w.name ?? w.id });
        for (const d of w.datasets ?? []) {
          models.push({ workspaceId: w.id, id: uuid(d.id, 'Returned model'), name: d.name ?? d.id,
            configuredBy: d.configuredBy, endorsement: d.endorsementDetails?.endorsement,
            sensitivityLabel: d.sensitivityLabel?.labelId });
        }
      }
    } catch (error) {
      if (!(error instanceof CollectionError)) throw error;
      for (const id of batch) errors.push({ scope: id, detail: error.message });
    }
  }
  return { schemaVersion: '1.0', kind: 'discovery', collectedAt: new Date().toISOString(),
    scope: { allWorkspaces, workspaceIds: ids }, workspaces, models, errors,
    note: 'Inventory only. Admin discovery does not grant model-definition access or prove AI readiness.' };
}
