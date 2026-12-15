export const OPTIMIZE = 'https://learn.microsoft.com/en-us/power-bi/create-reports/copilot-evaluate-data';
export const INSTRUCTIONS = 'https://learn.microsoft.com/en-us/power-bi/create-reports/copilot-prepare-data-ai-instructions';
export const AI_SCHEMA = 'https://learn.microsoft.com/en-us/power-bi/create-reports/copilot-prepare-data-ai-data-schema';
export const ANSWERS = 'https://learn.microsoft.com/en-us/power-bi/create-reports/copilot-prepare-data-ai-verified-answers';
export const AI_ENVIRONMENT_FOLLOW_UP = 'Before using this model with your intended AI experience, confirm that your licenses, Fabric capacity and tenant settings meet its requirements. Requirements vary by experience.';
export const REVIEW_CONTRACT_VERSION = 3;
export const RECOMMENDATION_CATEGORIES = [
  { id: 'ai-readiness', title: 'AI readiness' },
  { id: 'semantic-model', title: 'Semantic model' },
  { id: 'dax', title: 'DAX and calculations' },
];
// Each topic needs an evidence-backed observation or an explicit limitation.
export const REVIEW_TOPICS = {
  context: ['question-coverage'],
  architecture: ['grain-and-roles', 'filter-paths', 'dates-and-sorting', 'measure-aggregation', 'units-and-formats'],
  naming: ['vocabulary-and-ambiguity'],
  descriptions: ['meaning-and-consistency', 'calculation-item-guidance'],
  instructions: ['metric-and-date-routing', 'model-contradictions'],
  schema: ['question-scope', 'dependency-limitations'],
  answers: ['available-answer-evidence'],
  validation: ['review-boundaries'],
};
export const RUBRIC = {
  name: 'Independent AI-readiness review methodology; source: Microsoft skills-for-fabric',
  revision: '4c3986d2e5b498ce2d6e6025533b94b5e5bb2ccd',
  url: 'https://github.com/microsoft/skills-for-fabric/blob/4c3986d2e5b498ce2d6e6025533b94b5e5bb2ccd/skills/semantic-model-authoring/references/semantic-model-ai-readiness.md',
  aiGuidance: {
    revision: '28efc4325178705d591aab15317f5b5e3fb7c05f',
    url: 'https://github.com/microsoft/skills-for-fabric/blob/28efc4325178705d591aab15317f5b5e3fb7c05f/skills/semantic-model-authoring/references/optimize-for-ai.md',
  },
  modelingGuidance: {
    revision: '28efc4325178705d591aab15317f5b5e3fb7c05f',
    url: 'https://github.com/microsoft/skills-for-fabric/blob/28efc4325178705d591aab15317f5b5e3fb7c05f/skills/semantic-model-authoring/references/kb/modeling-standards.md',
  },
  daxGuidance: {
    revision: '28efc4325178705d591aab15317f5b5e3fb7c05f',
    url: 'https://github.com/microsoft/skills-for-fabric/blob/28efc4325178705d591aab15317f5b5e3fb7c05f/skills/semantic-model-authoring/references/kb/dax.md',
  },
  reportGuidance: {
    revision: 'ec8d7ec2e0219e49061d981dc1a5215e6623a3b2',
    url: 'https://github.com/microsoft/skills-for-fabric/blob/ec8d7ec2e0219e49061d981dc1a5215e6623a3b2/skills/powerbi-report-cli/references/authoring/expressions.md',
    copilotUrl: 'https://learn.microsoft.com/en-us/power-bi/explore-reports/copilot-pane-summarize-content#best-practices',
  },
  documentationChecked: '2026-10-30',
  approach: 'Built to extend the Fabric skill AI-readiness guidance with independently implemented collection, assessment and reporting, not replace the skill. Informed by Microsoft Learn and the skills-for-fabric AI-readiness reference; not an official Microsoft extension, technical plug-in, or approved scoring or certification standard. Current Microsoft Learn takes precedence. Recommendations only.',
};

// Coverage is deliberately separate from automated findings: a packet is not a review.
export const AREAS = [
  ['context', 'Business context and consumption', OPTIMIZE, [],
    'Ask for intended AI experiences, common questions, approved metrics, vocabulary, ambiguity and expected results. Do not infer business definitions from names.'],
  ['architecture', 'Model architecture and measures', OPTIMIZE, ['103', '106', '301', '307', '701', '702', '703', '705', '706', '707'],
    'Review fact/dimension roles, grain, relationship and date design, data types, hierarchies, aggregation, measure formats and calculation groups using captured evidence. Consider higher-grain facts and legitimate detail fields. Disconnected tables, inactive relationships and repeated expressions can be intentional. No data profiling, BPA or performance execution is performed.'],
  ['naming', 'Business naming and terminology', OPTIMIZE, ['201'],
    'Review exposed names against supplied vocabulary, language and ambiguous terms. Synonyms and usage telemetry are not extracted. Naming heuristics do not prove names are good.'],
  ['descriptions', 'Descriptions and calculation guidance', OPTIMIZE, ['202', '206', '308', '704'],
    'Review preferred usage, units, grain, disambiguation and contradictions. For calculation groups, review the group column description for item usage. Length alone does not establish a truncation rule across AI experiences.'],
  ['instructions', 'Model AI instructions', INSTRUCTIONS, [],
    'Review returned instructions for metric routing, fiscal/calendar rules, default groupings, terminology and contradictions. Draft advice only; users configure Prep data for AI.'],
  ['schema', 'AI data schema and dependencies', AI_SCHEMA, ['203'],
    'Review returned schema choices against intended questions. Resolved dependencies, effective Auto selection and actual runtime scope are not collected. Visibility is not security. Users configure Prep data for AI.'],
  ['answers', 'Verified Answers and candidate questions', ANSWERS, [],
    'Only file inventory/readability is collected, not trigger phrases or visual semantics. Suggest candidate questions from approved business context; do not claim existing answers were evaluated. Users configure and test them in Power BI.'],
  ['validation', 'Prerequisites, security and runtime validation', OPTIMIZE, [],
    'Tenant/capacity settings, Approved for Copilot status, effective-user security, data quality and answer accuracy are not tested. Obtain owner validation and test representative questions in the intended experience.'],
].map(([id, title, documentationUrl, checks, boundary]) => ({
  id, title, documentationUrl, checks: checks.map(n => `SM-AI-${n}`), boundary,
}));

export function guidanceCoverage(findings, configurationEvidence) {
  const configKey = { instructions: 'ai-instructions', schema: 'ai-schema', answers: 'verified-answers' };
  return AREAS.map(area => ({
    ...area,
    topics: REVIEW_TOPICS[area.id],
    status: 'not reviewed',
    executedChecks: area.checks.filter(id => findings.some(f => f.checkId === id)),
    configurationStatus: configKey[area.id]
      ? configurationEvidence.find(c => c.key === configKey[area.id])?.status : undefined,
  }));
}

export function reviewEvidence(input) {
  const evidence = [];
  const add = (kind, name, metadata) => {
    evidence.push({ ref: `E${evidence.length + 1}`, kind, name, metadata, source: input.source });
  };
  for (const t of input.model.tables) {
    add('table', t.name, { description: t.description ?? '', isHidden: t.isHidden === true,
      dataCategory: t.dataCategory ?? null,
      isCalculationGroup: t.calculationGroup != null,
      calculationItemsReturned: Array.isArray(t.calculationGroup?.calculationItems),
      calculationItems: (t.calculationGroup?.calculationItems ?? []).map(i => ({
        name: i.name, description: i.description ?? '', expression: i.expression ?? null,
      })) });
    for (const c of t.columns ?? []) add('column', `${t.name}[${c.name}]`, {
      description: c.description ?? '', dataType: c.dataType ?? null, type: c.type ?? 'data',
      isHidden: c.isHidden === true || t.isHidden === true, summarizeBy: c.summarizeBy ?? 'default',
      isDefaultLabel: c.isDefaultLabel === true, formatString: c.formatString ?? null,
      dataCategory: c.dataCategory ?? null, isKey: c.isKey === true,
      sortByColumn: c.sortByColumn ?? null, expression: c.expression ?? null,
    });
    for (const m of t.measures ?? []) add('measure', `${t.name}[${m.name}]`, {
      description: m.description ?? '', expression: m.expression ?? null,
      isHidden: m.isHidden === true || t.isHidden === true, formatString: m.formatString ?? null,
      displayFolder: m.displayFolder ?? null,
      dynamicFormatExpression: m.formatStringDefinition?.expression ?? null,
    });
    for (const h of t.hierarchies ?? []) add('hierarchy', `${t.name}[${h.name}]`, {
      levels: (h.levels ?? []).map(l => ({ name: l.name, column: l.column, ordinal: l.ordinal })),
    });
  }
  for (const r of input.model.relationships ?? []) add('relationship', r.name, {
    fromTable: r.fromTable, fromColumn: r.fromColumn, toTable: r.toTable, toColumn: r.toColumn,
    fromCardinality: r.fromCardinality ?? 'many', toCardinality: r.toCardinality ?? 'one',
    crossFilteringBehavior: r.crossFilteringBehavior ?? 'oneDirection', isActive: r.isActive !== false,
  });
  if (input.prep.schema) add('ai-schema', 'Returned AI schema (may be unsupported)', input.prep.schema);
  if (input.prep.instructionsText !== undefined) add('instructions', 'Returned model AI instructions', {
    text: input.prep.instructionsText,
  });
  return evidence;
}
