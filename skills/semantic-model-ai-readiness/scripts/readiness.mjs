#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assess } from './lib/assess.mjs';
import { ApiClient, azureTokenProvider, collectWorkspaces, collectWorkspaceNames, collectConfiguredBy, discover, uuid } from './lib/collect.mjs';
import { render, writeOutputs, makeRunId } from './lib/report.mjs';
import { RUBRIC, REVIEW_CONTRACT_VERSION } from './lib/guidance.mjs';
import { collectReportMetadata } from './lib/report-metadata.mjs';

export const VERSION = '0.6.0';
const HELP = `Semantic Model AI Readiness ${VERSION} (Node.js 22+; no npm dependencies)

  node readiness.mjs scan --tenant <uuid> --workspace <uuid> [--workspace <uuid>] --out <new-folder>
  node readiness.mjs scan --tenant <uuid> --workspace <uuid> --model <uuid> --out <new-folder>
  node readiness.mjs discover --tenant <uuid> --workspace <uuid> --out <new-folder>
  node readiness.mjs discover --tenant <uuid> --all-workspaces --out <new-folder>

Options:
  --domain <text>      Approved business domain (context, not validation)
  --agent <text>       Intended Data Agent (context, not a connection)
  --consumption <text> Intended AI/report consumption experience (user-provided context)
  --business-context <text> Approved metrics, vocabulary and questions (user-provided, not verified)
  --include-governance Fetch admin governance metadata through APIs for the named workspaces (separate approval required)
  --report-workspace <uuid> Opt in to report metadata collection in this approved workspace; repeat for more workspaces
  --out <new-folder>   Must not already exist. Keep confidential outputs outside Git.
  --help              Show usage

Live operations require customer-approved scope and an existing Azure CLI login.
Collection uses APIs only; no model, questions, or inventory input files are accepted.
HTML/JSON files are generated outputs and assistant-managed review artifacts.
Discovery never triggers deep scanning. scan only touches named workspaces/models.
Public Azure cloud only. No model writes, row queries, or AI provider calls.
Outputs include workspace names, configured-by identities when returned, selected measure DAX and returned AI instruction text; approve handling before scanning.
Report collection additionally retains report names, descriptions, visual labels and field bindings.
Exit: 0 complete capture; 2 partial/failed collection; 1 invalid input/fatal error.
Exit 0 is NOT an AI-readiness pass.
`;

export async function main(args = process.argv.slice(2), { client: providedClient } = {}) {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: {
      help: { type: 'boolean' }, out: { type: 'string' },
      tenant: { type: 'string' }, workspace: { type: 'string', multiple: true, default: [] },
      model: { type: 'string', multiple: true, default: [] }, 'all-workspaces': { type: 'boolean' },
      domain: { type: 'string' }, agent: { type: 'string' }, 'include-governance': { type: 'boolean' },
      consumption: { type: 'string' }, 'business-context': { type: 'string' },
      'report-workspace': { type: 'string', multiple: true, default: [] },
    },
  });
  if (values.help || !positionals.length) { console.log(HELP); return 0; }
  const [command] = positionals;
  if (!['scan', 'discover'].includes(command) || positionals.length !== 1) throw new Error('Choose scan or discover; see --help. Exported-model assessment is not supported.');
  if (!values.out) throw new Error('--out must name a new output directory.');
  try {
    await lstat(path.resolve(values.out));
    throw new Error('Output directory already exists. Choose a new directory; previous runs are never overwritten.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  values.tenant = uuid(values.tenant, 'Tenant').toLowerCase();
  values.workspace = [...new Set(values.workspace.map(id => uuid(id, 'Workspace').toLowerCase()))];
  values.model = [...new Set(values.model.map(id => uuid(id, 'Model').toLowerCase()))];
  values['report-workspace'] = [...new Set(values['report-workspace'].map(id => uuid(id, 'Report workspace').toLowerCase()))];
  if (command === 'scan' && (!values.workspace.length || values['all-workspaces'])) throw new Error('scan requires explicit workspace IDs; tenant-wide deep scanning is not implicit.');
  if (values.model.length && values.workspace.length !== 1) throw new Error('Model filtering requires exactly one workspace.');
  if (command === 'discover' && (values.model.length || values['report-workspace'].length || values['include-governance'] || values.domain || values.agent || values.consumption || values['business-context'])) throw new Error('discover accepts tenant and workspace scope only.');
  const client = providedClient ?? new ApiClient({ token: azureTokenProvider(values.tenant) });
  if (command === 'discover') {
    const inventory = { ...await discover(client, values.workspace, values['all-workspaces'] ?? false), tenantId: values.tenant };
    const output = await writeOutputs(values.out, { 'discovery.json': JSON.stringify(inventory, null, 2) });
    console.log(`Inventory: ${path.join(output, 'discovery.json')}\n${inventory.models.length} models; ${inventory.errors.length} collection errors. No readiness assessment performed.`);
    return inventory.errors.length ? 2 : 0;
  }
  const governance = values['include-governance'] ? await discover(client, values.workspace) : null;
  const collection = await collectWorkspaces(client, values.workspace, values.model, governance?.models);
  const workspaces = await collectWorkspaceNames(client, values.workspace);
  const configuredBy = await collectConfiguredBy(client, collection.models);
  for (const workspace of workspaces.filter(w => w.nameError)) {
    console.warn(`Workspace name unavailable for ${workspace.id}: ${workspace.nameError} The workspace ID will be shown instead.`);
  }
  const assessed = collection.models.map(m => m.captureStatus === 'FAILED' ? m : assess({ ...m, configuredBy: configuredBy.get(m) }));
  if (values['report-workspace'].length) {
    const reportMetadata = await collectReportMetadata(client, values['report-workspace'], assessed);
    for (const model of assessed) model.reportMetadata = reportMetadata.get(model);
  }
  const report = {
    schemaVersion: '4.0', engineVersion: VERSION, reviewContractVersion: REVIEW_CONTRACT_VERSION,
    rubric: RUBRIC, runId: makeRunId(), collectedAt: new Date().toISOString(),
    mode: command, tenantId: values.tenant,
    context: { domain: values.domain, agent: values.agent, consumption: values.consumption, businessContext: values['business-context'], questions: [] },
    scope: { workspaceIds: values.workspace, modelIds: values.model, ...(values['report-workspace'].length ? { reportWorkspaceIds: values['report-workspace'] } : {}) },
    inventory: collection.inventory, workspaces,
    errors: [...(governance?.errors ?? []).map(error => ({ ...error, detail: `Admin governance collection: ${error.detail}` })), ...collection.errors,
      ...collection.models.filter(model => model.captureStatus === 'FAILED').map(model => ({
        scope: model.workspaceId, modelId: model.id, detail: `Model capture failed: ${model.error}`,
      }))],
    models: assessed,
  };
  const output = await writeOutputs(values.out, {
    'index.html': render(report), 'assessment.json': JSON.stringify(report, null, 2),
  });
  const incomplete = report.errors.length || report.models.some(m => m.captureStatus !== 'SUCCESS' || m.reportMetadata?.status === 'partial');
  console.log(`Preliminary scan report: ${path.join(output, 'index.html')}\nEvidence: ${path.join(output, 'assessment.json')}\n${report.models.length} targeted models; ${incomplete ? 'partial/failed collection (review coverage)' : 'complete definition capture'}. Assistant review has not been attached. Complete the skill's review and verify the reviewed assessment before delivering it as final.`);
  return incomplete ? 2 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then(code => { process.exitCode = code; }).catch(error => {
    console.error(`Assessment stopped: ${error.message}`);
    process.exitCode = 1;
  });
}
