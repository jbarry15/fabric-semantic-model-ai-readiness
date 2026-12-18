import { parseArgs } from 'node:util';
import path from 'node:path';
import { robustScenarios } from './fixtures/robust-models.mjs';
import { syntheticReview } from './fixtures/robust-review.mjs';
import { serviceDeskScenario, serviceDeskReview } from './fixtures/service-desk.mjs';
import { portfolioScenarios, portfolioModelReview } from './fixtures/portfolio-models.mjs';
import { daxScenarios, daxModelReview } from './fixtures/dax-models.mjs';
import { normalizeModel } from '../scripts/lib/model.mjs';
import { assess } from '../scripts/lib/assess.mjs';
import { RUBRIC, REVIEW_CONTRACT_VERSION } from '../scripts/lib/guidance.mjs';
import { readQuestions } from '../scripts/lib/questions.mjs';
import { render, writeOutputs } from '../scripts/lib/report.mjs';
import { VERSION } from '../scripts/readiness.mjs';
import { attachReview } from '../scripts/lib/review.mjs';

// Development harness only: never calls the live collector or any network API.
const { values } = parseArgs({ options: { out: { type: 'string' }, scenario: { type: 'string', default: 'retail' },
  'report-preview': { type: 'boolean' } } });
if (!values.out) throw new Error('Usage: node tests\\render-synthetic.mjs --out <new-folder>');
if (!['retail', 'service-desk', 'portfolio', 'dax-review'].includes(values.scenario)) throw new Error('Scenario must be retail or service-desk, portfolio, or dax-review.');
const serviceDesk = values.scenario === 'service-desk';
const portfolio = values.scenario === 'portfolio';
const daxReview = values.scenario === 'dax-review';
const modelQuestions = portfolio || daxReview;
const scenarios = portfolio ? [...robustScenarios(), serviceDeskScenario(), ...portfolioScenarios()]
  : daxReview ? daxScenarios() : serviceDesk ? [serviceDeskScenario()] : robustScenarios();
const models = scenarios.map((scenario, index) => {
  const identity = {
    id: `00000000-0000-0000-0000-00000000000${index + 2}`,
    workspaceId: portfolio ? `10000000-0000-0000-0000-${String(Math.max(1, index)).padStart(12, '0')}` : '00000000-0000-0000-0000-000000000001', name: scenario.name,
    source: 'Bundled synthetic fixture; no tenant connection or scan',
    configuredBy: index === 0
      ? { status: 'captured', value: 'sample.owner@example.invalid', source: 'Synthetic example' }
      : { status: 'not returned', detail: 'Configured-by metadata was not returned in this synthetic example.' },
  };
  readQuestions(JSON.stringify(scenario.questions));
  const captured = assess(normalizeModel(scenario.parts, identity));
  return modelQuestions ? { ...captured, businessQuestions: readQuestions(JSON.stringify(scenario.questions)) } : captured;
});
if (values['report-preview']) models[0].reportMetadata = {
  status: 'captured', workspaceIds: ['fictional-workspace'], limitations: [], reports: [{
    id: 'fictional-report', workspaceId: 'fictional-workspace', name: 'Fictional retail overview',
    description: 'Synthetic report for illustration only.', status: 'captured', ref: 'R1', unmatchedVisuals: 0,
    pages: [{ id: 'sales', name: 'Sales overview', visuals: [{
      id: 'revenue', ref: 'R2', type: 'barChart',
      title: { status: 'captured', value: 'Revenue breakdown by category' },
      subtitle: { status: 'captured', value: 'Current product categories' },
      fields: [{ kind: 'measure', table: 'Sales', name: 'Revenue USD', role: 'Y' },
        { kind: 'column', table: 'Product', name: 'Category', role: 'Category' }], unsupportedBindings: 0,
    }] }],
  }],
};
const report = {
  schemaVersion: '4.0', reviewContractVersion: REVIEW_CONTRACT_VERSION, engineVersion: VERSION,
  rubric: RUBRIC, runId: portfolio ? 'SYNTHETIC-SIX-MODEL-PORTFOLIO-NOT-A-TENANT-SCAN'
    : daxReview ? 'SYNTHETIC-DAX-REVIEW-NOT-A-TENANT-SCAN'
    : serviceDesk ? 'SYNTHETIC-SERVICE-DESK-NOT-A-TENANT-SCAN' : 'SYNTHETIC-RETAIL-COMPARISON-NOT-A-TENANT-SCAN',
  collectedAt: new Date().toISOString(), mode: 'scan',
  tenantId: '00000000-0000-0000-0000-000000000000',
  context: { domain: portfolio ? 'Fictional six-model tenant-style portfolio' : daxReview ? 'Synthetic DAX and modeling review laboratory' : serviceDesk ? 'Synthetic service-desk review laboratory' : 'Synthetic retail review laboratory', consumption: 'Synthetic Copilot review exercise; no live AI answer testing',
    questions: modelQuestions ? [] : readQuestions(JSON.stringify(scenarios[0].questions)) },
  scope: { workspaceIds: [...new Set(models.map(m => m.workspaceId))], modelIds: models.map(m => m.id) },
  inventory: models.map(m => ({ id: m.id, workspaceId: m.workspaceId, name: m.name, selected: true })),
  errors: [], models,
};
const draft = portfolio ? {
  runId: report.runId, reviewer: 'Authored reviews of six exact fictional snapshots; no tenant access, query execution or owner approval',
  models: [
    ...syntheticReview({ ...report, models: models.slice(0, 2), context: { ...report.context, questions: scenarios[0].questions } }).models,
    ...serviceDeskReview({ ...report, models: [models[2]], context: { ...report.context, questions: scenarios[2].questions } }).models,
    ...models.slice(3).map(m => portfolioModelReview(m, m.businessQuestions)),
  ],
} : daxReview ? {
  runId: report.runId, reviewer: 'Authored reviews of two exact fictional DAX snapshots; no tenant access, query execution or owner approval',
  models: models.map(m => daxModelReview(m, m.businessQuestions)),
} : serviceDesk ? serviceDeskReview(report) : syntheticReview(report);
if (values['report-preview']) draft.models[0].reportReview = {
  status: 'reviewed', detail: 'Fictional illustration; confirm the report author’s intended meaning.',
  recommendations: [{ title: 'Confirm revenue by category context',
    reason: 'The fictional visual associates revenue and product category.',
    recommendation: 'Confirm the association and definitions with the model owner.',
    evidenceRefs: ['R2'], documentationUrl: 'https://learn.microsoft.com/en-us/power-bi/explore-reports/copilot-pane-summarize-content' }],
};
const reviewed = attachReview(report, draft);
await writeOutputs(path.resolve(values.out), {
  'capture.json': JSON.stringify(report, null, 2),
  'review.json': JSON.stringify(draft, null, 2),
  'assessment.json': JSON.stringify(reviewed, null, 2), 'index.html': render(reviewed),
  ...(portfolio ? { 'demo-models.json': JSON.stringify(scenarios.map((s, i) => ({
    name: s.name, workspaceId: models[i].workspaceId, scenario: s.slug,
    questions: s.questions.length,
    automatedIssues: models[i].findings.filter(f => f.result === 'issue detected').map(f => f.checkId),
    questionStatuses: reviewed.models[i].contextualReview.questionCoverage.map(q => q.status),
  })), null, 2) } : {}),
});
for (const scenario of scenarios) {
  await writeOutputs(path.join(values.out, scenario.slug), {
    'model.bim': scenario.parts['model.bim'],
    'questions.json': JSON.stringify(scenario.questions, null, 2),
    'expected-review.json': JSON.stringify(scenario.expectations, null, 2),
  });
  await writeOutputs(path.join(values.out, scenario.slug, 'Copilot'), {
    'schema.json': scenario.parts['Copilot/schema.json'],
  });
  await writeOutputs(path.join(values.out, scenario.slug, 'Copilot', 'Instructions'), {
    'instructions.md': scenario.parts['Copilot/Instructions/instructions.md'],
  });
}
console.log(`Fully reviewed synthetic examples; no live Fabric pull: ${path.resolve(values.out)}`);
