import { lstat, readFile } from 'node:fs/promises';

const MAX_FILE_BYTES = 64 * 1024 * 1024;
const relevant = name => name === 'model.bim' || name === 'diagramLayout.json' || /^Copilot\/.*\.(json|md)$/i.test(name);

export function parseJson(text, label) {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(`Invalid JSON in ${label}; inspect the source locally. No source text was logged.`);
  }
}

export function screenCredentials(text, label) {
  const patterns = [
    /\b(?:password|pwd|client[_ -]?secret|accountkey|accesskey|api[_-]?key)\s*["']?\s*[:=]\s*["']?[^\s"',;}{]{8,}/i,
    /\bBearer\s+[A-Za-z0-9._~+/-]{16,}/i,
    /[?&]sig=[A-Za-z0-9%+/=]{12,}/i,
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/,
  ];
  const lines = text.split(/\r?\n/);
  const index = lines.findIndex(line => patterns.some(pattern => pattern.test(line)));
  if (index >= 0) {
    throw new Error(`Possible credential in ${label}:${index + 1}. Remove it from the source and rotate it if real; no value was logged.`);
  }
}

// Local inputs are inventory and report artifacts, never exported model definitions.
export async function readText(file) {
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_FILE_BYTES) {
    throw new Error(`Input must be a regular file no larger than 64 MiB: ${file}`);
  }
  const text = await readFile(file, 'utf8');
  screenCredentials(text, file);
  return text;
}

export function decodeParts(response) {
  const list = response.definition?.parts ?? response.parts;
  if (!Array.isArray(list) || !list.length) throw new Error('Definition response has no parts.');
  const parts = {};
  for (const part of list) {
    const name = part.path?.replaceAll('\\', '/');
    if (!name || name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.split('/').some(s => s === '..' || s === '.')) {
      throw new Error('Definition contains an unsafe part path.');
    }
    if (Object.hasOwn(parts, name)) throw new Error(`Duplicate definition part: ${name}`);
    if (part.payloadType !== 'InlineBase64' || typeof part.payload !== 'string'
      || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(part.payload)) {
      throw new Error(`Unsupported or invalid definition payload: ${name}`);
    }
    const text = Buffer.from(part.payload, 'base64').toString('utf8');
    if (Buffer.byteLength(text) > MAX_FILE_BYTES) throw new Error(`Definition part too large: ${name}`);
    screenCredentials(text, name);
    if (relevant(name)) parts[name] = text;
  }
  return parts;
}

function normalizeDescription(item) {
  const value = item.description;
  if (value == null || typeof value === 'string') return;
  if (!Array.isArray(value) || !value.every(line => typeof line === 'string')) {
    throw new Error('Model descriptions must be strings or arrays of strings.');
  }
  item.description = value.join('\n');
}

function validateModel(model) {
  if (!model || !Array.isArray(model.tables) || !model.tables.length) throw new Error('Model must contain a nonempty tables array.');
  normalizeDescription(model);
  for (const list of [model.tables, model.relationships ?? [], model.roles ?? [],
    ...model.tables.flatMap(t => [t.columns ?? [], t.measures ?? [], t.hierarchies ?? [], t.partitions ?? []])]) {
    if (!Array.isArray(list) || list.some(item => !item || typeof item.name !== 'string')) {
      throw new Error('Invalid model object collection; names and arrays are required.');
    }
    const names = list.map(item => item.name.toLowerCase());
    if (new Set(names).size !== names.length) throw new Error('Duplicate object names in a model collection.');
    for (const item of list) {
      normalizeDescription(item);
      for (const key of ['isHidden', 'isActive', 'isDefaultLabel', 'isKey']) {
        if (item[key] != null && typeof item[key] !== 'boolean') throw new Error(`Invalid boolean model property: ${key}`);
      }
      for (const key of ['dataType', 'sortByColumn', 'dataCategory', 'formatString', 'displayFolder']) {
        if (item[key] != null && typeof item[key] !== 'string') throw new Error(`Invalid text model property: ${key}`);
      }
    }
  }
  for (const t of model.tables) {
    if (t.calculationGroup && (typeof t.calculationGroup !== 'object' || Array.isArray(t.calculationGroup)
      || !Array.isArray(t.calculationGroup.calculationItems ?? [])
      || (t.calculationGroup.calculationItems ?? []).some(i => !i || typeof i.name !== 'string'))) {
      throw new Error('Invalid calculation item collection in returned model metadata.');
    }
    for (const item of t.calculationGroup?.calculationItems ?? []) normalizeDescription(item);
    for (const h of t.hierarchies ?? []) {
      if (!Array.isArray(h.levels ?? []) || (h.levels ?? []).some(l => !l || typeof l.column !== 'string')) {
        throw new Error('Invalid hierarchy levels in returned model metadata.');
      }
      for (const level of h.levels ?? []) normalizeDescription(level);
    }
  }
  for (const r of model.relationships ?? []) {
    if ((r.crossFilteringBehavior && !['oneDirection', 'bothDirections', 'automatic'].includes(r.crossFilteringBehavior))
      || [r.fromCardinality, r.toCardinality].some(c => c && !['one', 'many'].includes(c))) {
      throw new Error('Unsupported relationship cardinality or filter behavior; no structural pass is inferred.');
    }
    for (const side of ['from', 'to']) {
      const t = model.tables.find(t => t.name === r[`${side}Table`]);
      if (!t || !(t.columns ?? []).some(c => c.name === r[`${side}Column`])) {
        throw new Error('Relationship references an absent table/column; the returned definition is incomplete or invalid.');
      }
    }
  }
  return model;
}

function diagramLayout(text, tables) {
  if (text == null) return { status: 'unavailable', detail: 'No saved diagram layout was returned.' };
  let layout;
  try {
    layout = parseJson(text, 'diagramLayout.json');
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return { status: 'unavailable', detail: 'The returned diagram layout could not be read.' };
  }
  if (!Array.isArray(layout?.diagrams)) return { status: 'unavailable', detail: 'The returned diagram layout has no usable diagrams.' };
  const priority = name => name === layout.defaultDiagram ? 0 : name === layout.selectedDiagram ? 1 : name === 'All tables' ? 2 : 3;
  const diagrams = layout.diagrams.filter(diagram => typeof diagram?.name === 'string' && Array.isArray(diagram.nodes))
    .sort((a, b) => priority(a.name) - priority(b.name));
  for (const diagram of diagrams) {
    const positions = [];
    for (const table of tables) {
      const byLineage = table.lineageTag ? diagram.nodes.filter(node => node?.nodeLineageTag === table.lineageTag) : [];
      const matches = byLineage.length ? byLineage : diagram.nodes.filter(node => node?.nodeIndex === table.name);
      if (matches.length !== 1) break;
      const { x, y } = matches[0].location ?? {};
      if (![x, y].every(value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1_000_000)) break;
      positions.push({ name: table.name, x, y });
    }
    if (positions.length === tables.length && new Set(positions.map(position => `${position.x},${position.y}`)).size === tables.length) {
      return { status: 'captured', name: diagram.name, positions };
    }
  }
  return { status: 'unavailable', detail: 'No returned diagram contained usable positions for every table.' };
}

export function normalizeModel(parts, identity = {}) {
  const bim = parts['model.bim'];
  if (!bim) throw new Error('Expected model.bim in the requested TMSL definition; exported-model and TMDL assessment are not supported.');
  const json = parseJson(bim, 'model.bim');
  const model = json.model ?? json.database?.model ?? json.createOrReplace?.database?.model;
  if (!model) throw new Error('Expected a TMSL Database object with a model property.');
  validateModel(model);
  const prep = { artifacts: [], errors: [], unreadableArtifacts: [], schema: null, instructionsPresent: false, verifiedAnswerFiles: 0 };
  for (const [name, text] of Object.entries(parts).filter(([key]) => key.startsWith('Copilot/'))) {
    prep.artifacts.push(name);
    if (name.endsWith('.json')) {
      try {
        const value = parseJson(text, name);
        if (name === 'Copilot/schema.json') prep.schema = value;
      } catch (error) { prep.errors.push(error.message); prep.unreadableArtifacts.push(name); }
    }
    if (name === 'Copilot/Instructions/instructions.md') {
      prep.instructionsPresent = text.trim().length > 0;
      prep.instructionsText = text;
    }
    if (name.startsWith('Copilot/VerifiedAnswers/') && name.endsWith('.json') && !name.endsWith('/version.json')) {
      prep.verifiedAnswerFiles++;
    }
  }
  return {
    ...identity, name: identity.name || 'Semantic model', model, prep,
    modelMapLayout: diagramLayout(parts['diagramLayout.json'], model.tables), complete: true,
    captureStatus: prep.errors.length ? 'PARTIAL' : 'SUCCESS',
    coverage: [
      { source: 'TMSL definition', status: 'captured', detail: 'Model metadata captured through Fabric getDefinition; configured state, not runtime proof.' },
      { source: 'Prep for AI definition parts', status: prep.artifacts.length ? (prep.errors.length ? 'partial' : 'captured') : 'unavailable', detail: prep.errors.join(' ') || `${prep.artifacts.length} artifacts returned. Omission does not prove a feature is unconfigured.` },
    ],
  };
}
