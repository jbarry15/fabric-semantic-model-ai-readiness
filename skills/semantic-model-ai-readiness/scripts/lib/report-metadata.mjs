import { parseJson, screenCredentials } from './model.mjs';
import { CollectionError, uuid } from './collect.mjs';

const POWERBI = 'https://api.powerbi.com/v1.0/myorg';
const MAX_BYTES = 64 * 1024 * 1024;
class ReportMetadataError extends Error {}
function checkedText(value, label) {
  try { screenCredentials(value, label); }
  catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith('Possible credential in ')) throw error;
    throw new ReportMetadataError(error.message);
  }
}
const relevant = name => /^definition\/pages\/[^/]+\/page\.json$/i.test(name)
  || /^definition\/pages\/[^/]+\/visuals\/[^/]+\/visual\.json$/i.test(name);

function decodeReportParts(response) {
  const list = response.definition?.parts ?? response.parts;
  if (!Array.isArray(list) || !list.length) throw new ReportMetadataError('Report definition has no parts.');
  const parts = new Map(), seen = new Set();
  for (const part of list) {
    const name = part.path?.replaceAll('\\', '/');
    if (!name || name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.split('/').some(s => s === '.' || s === '..')) {
      throw new ReportMetadataError('Report definition contains an unsafe part path.');
    }
    if (seen.has(name)) throw new ReportMetadataError('Report definition contains duplicate part paths.');
    seen.add(name);
    if (!relevant(name)) continue;
    if (part.payloadType !== 'InlineBase64' || typeof part.payload !== 'string'
      || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(part.payload)
      || part.payload.length > Math.ceil(MAX_BYTES / 3) * 4) {
      throw new ReportMetadataError('Report definition contains an unsupported or oversized payload.');
    }
    const text = Buffer.from(part.payload, 'base64').toString('utf8');
    checkedText(text, 'report definition');
    let value;
    try { value = parseJson(text, 'report definition'); }
    catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith('Invalid JSON in ')) throw error;
      throw new ReportMetadataError(error.message);
    }
    parts.set(name, value);
  }
  if (![...parts.keys()].some(name => /\/page\.json$/i.test(name))) {
    throw new ReportMetadataError('Report definition format is unsupported or has no page metadata.');
  }
  return parts;
}

function staticLabel(container, property) {
  const obj = container?.[property];
  if (!Array.isArray(obj) || !obj.length) return { status: 'not returned' };
  const value = obj[0]?.properties?.text?.expr?.Literal?.Value;
  if (typeof value !== 'string' || !/^'(?:[^']|'')*'$/.test(value)) return { status: 'dynamic or unsupported' };
  return { status: 'captured', value: value.slice(1, -1).replaceAll("''", "'") };
}

function binding(field) {
  if (field?.Aggregation?.Expression) return binding(field.Aggregation.Expression);
  for (const type of ['Column', 'Measure']) {
    const item = field?.[type], table = item?.Expression?.SourceRef?.Entity;
    if (typeof table === 'string' && typeof item?.Property === 'string' && !item.Expression.SourceRef.Schema) {
      return { kind: type.toLowerCase(), table, name: item.Property };
    }
  }
  return null;
}

export function extractReportMetadata(response) {
  const parts = decodeReportParts(response), pages = [];
  for (const [name, page] of parts) {
    const match = /^definition\/pages\/([^/]+)\/page\.json$/i.exec(name);
    if (!match) continue;
    if (!page || typeof page !== 'object' || Array.isArray(page)) throw new ReportMetadataError('Invalid report page metadata.');
    pages.push({ id: match[1], name: typeof page.displayName === 'string' ? page.displayName : match[1], visuals: [] });
  }
  let unmatched = 0;
  for (const [name, data] of parts) {
    const match = /^definition\/pages\/([^/]+)\/visuals\/([^/]+)\/visual\.json$/i.exec(name);
    if (!match) continue;
    const page = pages.find(p => p.id === match[1]);
    if (!page) { unmatched++; continue; }
    const visual = data?.visual;
    if (!visual || typeof visual !== 'object' || Array.isArray(visual)) { unmatched++; continue; }
    const fields = [], unknown = [];
    for (const [role, state] of Object.entries(visual.query?.queryState ?? {})) {
      if (!Array.isArray(state?.projections)) { unknown.push(role); continue; }
      for (const projection of state.projections) {
        const found = binding(projection?.field);
        if (found) fields.push({ role, ...found });
        else unknown.push(role);
      }
    }
    page.visuals.push({ id: match[2], type: typeof visual.visualType === 'string' ? visual.visualType : 'unknown',
      title: staticLabel(visual.visualContainerObjects, 'title'),
      subtitle: staticLabel(visual.visualContainerObjects, 'subTitle'),
      fields, unsupportedBindings: unknown.length });
  }
  return { pages, unmatchedVisuals: unmatched };
}

export async function collectReportMetadata(client, workspaceIds, models) {
  const results = new Map(models.map(model => [model, { status: 'captured', workspaceIds, reports: [], limitations: [] }]));
  const noteAll = message => results.forEach(result => { result.status = 'partial'; result.limitations.push(message); });
  for (const workspaceId of workspaceIds) {
    let rows;
    try { rows = await client.list(`${POWERBI}/groups/${workspaceId}/reports`); }
    catch (error) {
      if (!(error instanceof CollectionError)) throw error;
      noteAll(`Report inventory unavailable for workspace ${workspaceId}: ${error.message}`);
      continue;
    }
    for (const row of rows) {
      if (!row.datasetId) {
        noteAll(`A report in workspace ${workspaceId} has no returned model ID and could not be matched.`);
        continue;
      }
      let datasetId;
      try { datasetId = uuid(row.datasetId, 'Returned model').toLowerCase(); }
      catch {
        noteAll(`A report in workspace ${workspaceId} has an invalid model ID and could not be matched.`);
        continue;
      }
      const targets = models.filter(m => typeof m.id === 'string' && m.id.toLowerCase() === datasetId);
      if (!targets.length) continue;
      let id;
      try { id = uuid(row.id, 'Returned report').toLowerCase(); }
      catch { noteAll(`A report in workspace ${workspaceId} has an invalid identity and could not be captured.`); continue; }
      let item;
      try {
        const name = typeof row.name === 'string' ? row.name : id;
        const description = typeof row.description === 'string' ? row.description : null;
        checkedText(name, 'report name');
        if (description) checkedText(description, 'report description');
        const metadata = extractReportMetadata(await client.reportDefinition(workspaceId, id));
        item = { id, workspaceId, name, description, status: 'captured', ...metadata };
      } catch (error) {
        if (!(error instanceof CollectionError) && !(error instanceof ReportMetadataError)) throw error;
        item = { id, workspaceId, status: 'unavailable', detail: error.message };
      }
      for (const model of targets) {
        const result = results.get(model);
        if (item.status !== 'captured' || item.unmatchedVisuals || item.pages?.some(p => p.visuals.some(v => v.unsupportedBindings))) result.status = 'partial';
        result.reports.push(item);
      }
    }
  }
  for (const result of results.values()) {
    let next = 1;
    for (const item of result.reports) {
      item.ref = `R${next++}`;
      for (const page of item.pages ?? []) for (const visual of page.visuals) visual.ref = `R${next++}`;
    }
  }
  return results;
}
