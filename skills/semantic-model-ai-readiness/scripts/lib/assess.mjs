import { RULES, NOT_ASSESSED, OPTIONAL_DIAGNOSTICS } from './rules.mjs';
import { guidanceCoverage, reviewEvidence, OPTIMIZE, AI_ENVIRONMENT_FOLLOW_UP } from './guidance.mjs';

const visible = item => item.isHidden !== true;
const keyLike = name => /(^|[\s_])(?:id|key|guid|uuid|sk|fk)(?:$|[\s_])|(?:Id|Key)$/.test(name);
const technical = name => /^(?:dim|fact|tbl)[_-]|[_]{2,}|^[A-Z]{2,}_[A-Z_0-9]+$/.test(name);
const label = item => item.table ? `${item.table}[${item.name}]` : item.name;

function suggestedTestPrompts(evidence) {
  const measure = evidence.find(item => item.kind === 'measure' && item.metadata.isHidden === false);
  const column = evidence.find(item => item.kind === 'column' && item.metadata.isHidden === false
    && !item.metadata.isKey && !keyLike(item.name.slice(item.name.indexOf('[') + 1, -1)));
  const subject = measure ?? column;
  if (!subject) return [];
  const common = measure ? `What is ${subject.name}?` : `Show the available values of ${subject.name}.`;
  const prompts = [{ category: 'common', text: common, evidenceRefs: [subject.ref] }];
  if (measure && column) {
    prompts.push({ category: 'common', text: `Show ${measure.name} by ${column.name}.`, evidenceRefs: [measure.ref, column.ref] });
  }
  prompts.push({ category: 'ambiguous', text: `Tell me about ${subject.name}.`, evidenceRefs: [subject.ref] });
  prompts.push({ category: 'edge', text: `${measure ? `What is ${subject.name}` : `Show ${subject.name}`} for [a valid filter value with no matching records]?`, evidenceRefs: [subject.ref] });
  return prompts;
}

export function assess(input) {
  const { model, prep } = input;
  const tables = model.tables;
  const columns = tables.flatMap(t => (t.columns ?? []).map(c => ({ ...c, table: t.name, parentHidden: !visible(t) })));
  const measures = tables.flatMap(t => (t.measures ?? []).map(m => ({ ...m, table: t.name, parentHidden: !visible(t) })));
  const objects = [...tables, ...columns, ...measures].filter(o => visible(o) && !o.parentHidden);
  const findings = [];
  const set = (id, result, evidence, subjects = []) => {
    const rule = RULES.find(r => r.checkId === `SM-AI-${id}`);
    if (!rule) throw new Error(`Unknown assessment check: ${id}`);
    findings.push({
      ...rule, result, evidence, evidenceSource: input.source,
      objects: subjects.map(o => ({ name: label(o), source: o.source ?? input.source })),
      remediationRoute: id === '203' ? 'Model-owner Prep for AI configuration' : 'Model-owner review',
    });
  };
  const observe = (id, items, detail) => set(id, items.length ? 'issue detected' : 'no issue detected',
    `${detail}: ${items.length}. This observation does not establish business suitability.`, items);

  observe('106', columns.filter(c => !c.parentHidden && visible(c) && keyLike(c.name)), 'Visible key-like columns (heuristic; review intended use)');
  observe('201', objects.filter(o => technical(o.name)), 'Technical-looking exposed names (heuristic)');
  observe('202', objects.filter(o => !o.description?.trim()), 'Visible objects without descriptions; description presence does not prove meaning');
  const longDescriptions = objects.filter(o => o.description?.length > 200);
  set('206', longDescriptions.length ? 'issue detected' : 'no issue detected',
    `${longDescriptions.length ? `${longDescriptions.length} visible description${longDescriptions.length === 1 ? ' exceeds' : 's exceed'} 200 characters.` : 'No visible descriptions exceed 200 characters.'} This observation does not establish business suitability.`, longDescriptions);
  const relationships = model.relationships ?? [];
  const unusual = relationships.filter(r => /both|automatic/i.test(r.crossFilteringBehavior ?? '')
    || (/many/i.test(r.fromCardinality ?? 'many') && /many/i.test(r.toCardinality ?? 'one')));
  observe('103', unusual,
    'Many-to-many, bidirectional or automatic-filter relationships needing business justification');
  set('301', measures.length ? 'no issue detected' : 'issue detected', `${measures.length} explicit measures observed; this check only detects absence. Business KPI coverage remains unverified.`);
  observe('307', columns.filter(c => visible(c) && !c.parentHidden
    && /int|double|decimal/i.test(c.dataType ?? '')
    && (keyLike(c.name) || /^(year|month|postal.?code|zip.?code)$/i.test(c.name))
    && !/^none$/i.test(c.summarizeBy ?? 'default')), 'Numeric identifier-like columns with aggregating/default summarization');
  const groups = tables.filter(t => t.calculationGroup);
  const groupGaps = groups.filter(t => !(t.columns ?? []).some(c => c.description?.trim()));
  set('308', groups.length ? (groupGaps.length ? 'issue detected' : 'no issue detected') : 'not applicable',
    `${groups.length} calculation groups; ${groupGaps.length} lack a described column. Column description presence does not prove item usage is explained.`, groupGaps);
  const linked = new Set(relationships.flatMap(r => [r.fromTable, r.toTable]));
  const relationshipTables = tables.filter(t => !t.calculationGroup);
  const disconnected = relationshipTables.length > 1 ? relationshipTables.filter(t => visible(t) && !linked.has(t.name)) : [];
  set('701', relationshipTables.length > 1 ? (disconnected.length ? 'issue detected' : 'no issue detected') : 'not applicable',
    `${disconnected.length} visible non-calculation-group tables have no relationship endpoint. Calculation groups are excluded; parameter/measure tables can intentionally be disconnected. No star-schema verdict is inferred.`, disconnected);
  const hierarchyGaps = tables.flatMap(t => (t.hierarchies ?? [])
    .filter(h => !(h.levels ?? []).length || h.levels.some(l => !(t.columns ?? []).some(c => c.name === l.column)))
    .map(h => ({ ...h, table: t.name })));
  const hierarchyCount = tables.reduce((n, t) => n + (t.hierarchies ?? []).length, 0);
  set('702', hierarchyCount ? (hierarchyGaps.length ? 'issue detected' : 'no issue detected') : 'not applicable',
    `${hierarchyCount} hierarchies; ${hierarchyGaps.length} empty or with absent column references. Logical ordering and missing business drill paths require contextual review.`, hierarchyGaps);
  observe('703', columns.filter(c => !c.parentHidden && visible(c) && (!c.type || c.type === 'data') && !c.dataType),
    'Visible data columns without a declared data type (not a data-quality or type-correctness test)');
  observe('704', objects.filter(o => o.description?.trim().toLowerCase() === o.name.trim().toLowerCase()),
    'Visible descriptions equal to the object name (case-insensitive exact comparison)');
  const expressions = new Map();
  for (const m of measures) {
    const text = Array.isArray(m.expression) ? m.expression.join('\n').trim() : typeof m.expression === 'string' ? m.expression.trim() : '';
    if (!text) continue;
    if (!expressions.has(text)) expressions.set(text, []);
    expressions.get(text).push(m);
  }
  observe('705', [...expressions.values()].filter(items => items.length > 1).flat(),
    'Measures sharing exactly the same nonempty DAX text after outer trimming (not semantic equivalence)');
  const endpointTypes = relationships.map(r => {
    const from = columns.find(c => c.table === r.fromTable && c.name === r.fromColumn);
    const to = columns.find(c => c.table === r.toTable && c.name === r.toColumn);
    return { relationship: r, from: from?.dataType, to: to?.dataType };
  });
  const typedEndpoints = endpointTypes.filter(r => typeof r.from === 'string' && r.from.trim()
    && typeof r.to === 'string' && r.to.trim());
  const typeDifferences = typedEndpoints.filter(r => r.from.trim().toLowerCase() !== r.to.trim().toLowerCase());
  set('706', !typedEndpoints.length ? 'not applicable' : typeDifferences.length ? 'issue detected' : 'no issue detected',
    `${typedEndpoints.length} relationships have both endpoint types declared; ${relationships.length - typedEndpoints.length} were not comparable. ${typeDifferences.length} declare different types. Differences are a review signal, not proof of incompatibility or invalid keys.`,
    typeDifferences.map(r => ({ name: `${r.relationship.name}: ${r.relationship.fromTable}[${r.relationship.fromColumn}] (${r.from}) -> ${r.relationship.toTable}[${r.relationship.toColumn}] (${r.to})` })));
  const sorted = columns.filter(c => typeof c.sortByColumn === 'string' && c.sortByColumn.length);
  const sortGaps = sorted.filter(c => c.sortByColumn === c.name
    || !columns.some(other => other.table === c.table && other.name === c.sortByColumn));
  set('707', !sorted.length ? 'not applicable' : sortGaps.length ? 'issue detected' : 'no issue detected',
    `${sorted.length} columns declare sort-by columns; ${sortGaps.length} have absent or self references. This does not verify value-level sort uniqueness or appropriate business ordering.`, sortGaps);
  const schema = prep.schema;
  const knownSchema = schema && typeof schema.$schema === 'string'
    && /\/semanticModel\/copilot\/schema\/1\.0\.0\/schema\.json$/.test(schema.$schema)
    && Array.isArray(schema.tables)
    && schema.tables.every(t => t && typeof t.name === 'string'
      && [undefined, 'Auto', 'Visible', 'Hidden'].includes(t.visibility)
      && ['columns', 'measures', 'hierarchies'].every(k => t[k] == null || (Array.isArray(t[k])
        && t[k].every(o => o && typeof o.name === 'string' && [undefined, 'Auto', 'Visible', 'Hidden'].includes(o.visibility)))));
  if (knownSchema) {
    const selected = schema.tables.filter(t => t.visibility === 'Visible');
    const hiddenSelections = [];
    for (const s of schema.tables.filter(t => t.visibility !== 'Hidden')) {
      const t = tables.find(t => t.name === s.name);
      if (!t) continue;
      if (!visible(t) && s.visibility === 'Visible') hiddenSelections.push(t);
      for (const kind of ['columns', 'measures']) {
        for (const entry of s[kind] ?? []) {
          const obj = (t[kind] ?? []).find(o => o.name === entry.name);
          if (obj && !visible(obj) && entry.visibility === 'Visible') hiddenSelections.push({ ...obj, table: t.name });
        }
      }
    }
    set('203', hiddenSelections.length ? 'issue detected' : 'no issue detected',
      `Recognized schema 1.0.0: ${schema.tables.length} table entries; ${selected.length} explicitly Visible. `
      + `${hiddenSelections.length} hidden model objects explicitly marked Visible in the AI schema. `
      + 'Validate relevance and effective scope for Auto/omitted entries; visibility is not an authorization boundary.', hiddenSelections);
  }
  const unreadable = prep.unreadableArtifacts ?? [];
  const schemaReturned = prep.artifacts.includes('Copilot/schema.json');
  const instructionsReturned = prep.artifacts.includes('Copilot/Instructions/instructions.md');
  const answerErrors = unreadable.filter(name => name.startsWith('Copilot/VerifiedAnswers/') && !name.endsWith('/version.json'));
  const configurationEvidence = [
    { key: 'prep-artifacts', title: 'Prep for AI artifact inventory',
      status: prep.errors.length ? 'unreadable' : prep.artifacts.length ? 'observed' : 'not returned',
      detail: `${prep.artifacts.length} definition parts returned; ${prep.errors.length} could not be read. Presence is not configuration quality.` },
    { key: 'ai-schema', title: 'AI data schema',
      status: schemaReturned ? (knownSchema ? 'observed' : 'unreadable') : 'not returned',
      detail: knownSchema ? `Recognized schema 1.0.0 with ${schema.tables.length} table entries. Relevance and effective scope still require customer validation.`
        : schemaReturned ? 'Invalid JSON or unsupported schema version/shape; the exposure check was not run.'
          : 'Schema was not returned; configuration absence is not proven and the exposure check was not run.' },
    { key: 'verified-answers', title: 'Verified Answer files',
      status: answerErrors.length ? 'unreadable' : prep.verifiedAnswerFiles ? 'observed' : 'not returned',
      detail: `${prep.verifiedAnswerFiles} candidate JSON files; ${answerErrors.length} unreadable. File count is not answer count or usefulness; no returned files does not prove missing configuration.` },
    { key: 'ai-instructions', title: 'Model AI instructions',
      status: instructionsReturned ? 'observed' : 'not returned',
      detail: instructionsReturned ? (prep.instructionsPresent ? 'Nonempty instructions returned; business correctness is unverified.' : 'Instructions file returned but empty; no business guidance was observed.')
        : 'Instructions were not returned; configuration absence is not proven.' },
  ].map(item => ({ ...item, evidenceSource: input.source }));
  const g = input.governance;
  const configuredByEvidence = input.configuredBy?.status === 'captured'
    ? `Configured-by metadata observed via ${input.configuredBy.source}. `
    : '';
  const customerValidation = [
    { title: 'Ownership, governance and approved reuse', detail: 'Confirm accountable owner/support, domain, curated source quality, classification and production approval.',
      evidence: `${configuredByEvidence}${g ? `Admin configured-by metadata ${g.configuredBy ? 'observed' : 'not returned'}; endorsement: ${g.endorsement ?? 'not returned'}; sensitivity label ${g.sensitivityLabel ? 'identifier observed' : 'not returned'}. None establishes approval.` : 'Admin governance context not supplied.'}` },
    { title: 'Business modeling context', detail: 'Confirm fact/dimension roles, grain, date/fiscal behavior, appropriate row labels and justified denormalization.' },
    { title: 'Prep for AI quality and agent scope', detail: 'Review effective AI schema, instruction meaning and useful Verified Answers; align actual Data Agent table selection with the intended questions.' },
    { title: 'Effective-user security and data handling', mandatory: true,
      detail: 'Required before production: establish required RLS/OLS, test representative consumer identities, document assessment-versus-consumer access and approve geography/AI-provider metadata handling.',
      evidence: `${model.roles?.length ?? 0} role definitions observed; role presence does not prove effective access.` },
    { title: 'Current tenant, capacity and runtime prerequisites', detail: AI_ENVIRONMENT_FOLLOW_UP },
    { title: 'Ground-truth runtime evaluation', detail: 'Create owner-approved common, ambiguous, edge-case and out-of-scope questions; execute them on the intended runtime and compare answers with trusted sources.' },
    { title: 'Remediation and release approval', detail: 'Assign issues to model, Prep for AI, agent or source-data owners; obtain customer signoff through normal release controls.' },
  ].map(item => ({ ...item, status: 'pending customer validation', documentationUrl: OPTIMIZE }));
  const gapStatus = findings.some(f => f.result === 'issue detected') ? 'Issues detected' : 'No issues detected by executed checks';
  findings.sort((a, b) => RULES.findIndex(r => r.checkId === a.checkId) - RULES.findIndex(r => r.checkId === b.checkId));
  const evidence = reviewEvidence(input);
  return {
    id: input.id, workspaceId: input.workspaceId, name: input.name, source: input.source,
    captureStatus: input.captureStatus, coverage: input.coverage, configuredBy: input.configuredBy, gapStatus,
    counts: { tables: tables.length, columns: columns.length, measures: measures.length, relationships: relationships.length },
    findings, configurationEvidence, guidanceCoverage: guidanceCoverage(findings, configurationEvidence),
    reviewEvidence: evidence, suggestedTestPrompts: suggestedTestPrompts(evidence), modelMapLayout: input.modelMapLayout, contextualReview: null,
    notAssessed: NOT_ASSESSED.map(item => ({ ...item })),
    optionalDiagnostics: OPTIONAL_DIAGNOSTICS.map(item => ({ ...item })),
    customerValidation,
  };
}
