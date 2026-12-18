import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir, rm, access } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { normalizeModel, readText, decodeParts, screenCredentials } from '../scripts/lib/model.mjs';
import { main } from '../scripts/readiness.mjs';
import { assess } from '../scripts/lib/assess.mjs';
import { RULES } from '../scripts/lib/rules.mjs';
import { AREAS, RUBRIC, REVIEW_TOPICS, REVIEW_CONTRACT_VERSION } from '../scripts/lib/guidance.mjs';
import { readQuestions } from '../scripts/lib/questions.mjs';
import { attachReview } from '../scripts/lib/review.mjs';
import { main as reviewMain } from '../scripts/review.mjs';
import { escapeHtml, render, writeOutputs } from '../scripts/lib/report.mjs';
import { renderModelMap } from '../scripts/lib/model-map.mjs';
import { ApiClient, CollectionError, azureTokenProvider, collectWorkspaces, collectWorkspaceNames, collectConfiguredBy, discover, retryDelay, uuid } from '../scripts/lib/collect.mjs';
import { collectReportMetadata, extractReportMetadata } from '../scripts/lib/report-metadata.mjs';
import { robustScenarios } from './fixtures/robust-models.mjs';
import { syntheticReview } from './fixtures/robust-review.mjs';
import { serviceDeskScenario, serviceDeskReview } from './fixtures/service-desk.mjs';
import { portfolioScenarios, portfolioModelReview } from './fixtures/portfolio-models.mjs';
import { daxScenarios, daxModelReview } from './fixtures/dax-models.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(here, 'fixtures', 'Contoso.SemanticModel');
const fixtureParts = async () => Object.fromEntries(await Promise.all(
  ['model.bim', 'Copilot/schema.json', 'Copilot/Instructions/instructions.md'].map(async name =>
    [name, await readFile(path.join(fixture, name), 'utf8')]),
));
const cli = path.join(here, '..', 'scripts', 'readiness.mjs');
const W = '00000000-0000-0000-0000-000000000001';
const M = '00000000-0000-0000-0000-000000000002';
const O = '00000000-0000-0000-0000-000000000003';
const baseModel = () => ({ model: { tables: [{ name: 'Sales', columns: [{ name: 'Amount', dataType: 'decimal', description: 'Amount.' }], measures: [{ name: 'Total', expression: '1', description: 'Total.' }] }] } });
const parts = () => ({ 'model.bim': JSON.stringify(baseModel()) });
const model = () => normalizeModel(parts(), { name: 'Sales', source: 'synthetic definition' });
const result = (report, id) => report.findings.find(f => f.checkId === `SM-AI-${id}`);
const definition = p => ({ definition: { parts: Object.entries(p).map(([name, text]) => ({ path: name, payloadType: 'InlineBase64', payload: Buffer.from(text).toString('base64') })) } });
const response = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers });
const temp = async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'semantic-readiness-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};
const api = (fetchImpl, more = {}) => new ApiClient({ token: async () => 'synthetic-test-token', fetchImpl, wait: async () => {}, ...more });

test('robust retail fixtures exercise exact automated signals and preserve contextual traps', () => {
  for (const scenario of robustScenarios()) {
    const captured = normalizeModel(scenario.parts);
    const evaluated = assess(captured);
    assert.equal(captured.captureStatus, 'SUCCESS');
    assert.equal(evaluated.counts.tables, 11);
    assert.equal(evaluated.counts.relationships, 11);
    assert.equal(evaluated.counts.columns, 41);
    assert.ok(evaluated.counts.measures >= 13);
    assert.equal(readQuestions(JSON.stringify(scenario.questions)).length, 6);
    assert.deepEqual(evaluated.findings.filter(f => f.result === 'issue detected').map(f => f.checkId),
      scenario.expectations.expectedAutomatedIssueIds);
    assert.ok(evaluated.reviewEvidence.some(e => e.metadata.dynamicFormatExpression));
    assert.ok(evaluated.reviewEvidence.some(e => e.metadata.calculationItems?.length === 2));
    assert.ok(evaluated.reviewEvidence.some(e => e.kind === 'column' && e.metadata.expression));
    assert.ok(!JSON.stringify(evaluated.reviewEvidence).includes('partitions'));
    assert.equal(evaluated.contextualReview, null);
    assert.ok(evaluated.guidanceCoverage.every(a => a.status === 'not reviewed'));
  }
});

test('robust fixtures pass through mocked live collection without a real token or network', async () => {
  const scenarios = robustScenarios();
  const ids = [M, O];
  const calls = [];
  const client = api(async url => {
    calls.push(url);
    if (url.includes('getDefinition')) {
      const index = ids.findIndex(id => url.includes(id));
      assert.notEqual(index, -1, 'Only synthetic model IDs may be fetched.');
      return response(definition(scenarios[index].parts));
    }
    assert.ok(url.endsWith(`/workspaces/${W}/semanticModels`));
    return response({ value: scenarios.map((s, i) => ({ id: ids[i], displayName: s.name })) });
  });
  const collection = await collectWorkspaces(client, [W]);
  assert.equal(collection.errors.length, 0);
  assert.equal(collection.models.length, 2);
  assert.equal(calls.length, 3);
  assert.ok(collection.models.every(m => m.captureStatus === 'SUCCESS'));
});

test('synthetic harness renders complete snapshot reviews without changing captured findings', async t => {
  const dir = await temp(t), output = path.join(dir, 'synthetic');
  const script = path.join(here, 'render-synthetic.mjs');
  const run = spawnSync(process.execPath, [script, '--out', output], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(await readFile(path.join(output, 'assessment.json'), 'utf8'));
  assert.equal(report.models.length, 2);
  assert.equal(report.context.questions.length, 6);
  assert.ok(report.models.every(m => m.source === 'Bundled synthetic fixture; no tenant connection or scan'));
  const capture = JSON.parse(await readFile(path.join(output, 'capture.json'), 'utf8'));
  const draft = JSON.parse(await readFile(path.join(output, 'review.json'), 'utf8'));
  assert.ok(capture.models.every(m => m.contextualReview === null));
  assert.deepEqual(draft, syntheticReview(capture));
  const html = await readFile(path.join(output, 'index.html'), 'utf8');
  assert.match(html, /No Fabric tenant was accessed/);
  assert.ok(!html.includes('Contextual review has not been performed'));
  for (const [index, model] of report.models.entries()) {
    assert.deepEqual(model.findings, capture.models[index].findings);
    assert.deepEqual(model.reviewEvidence, capture.models[index].reviewEvidence);
    assert.deepEqual(model.coverage, capture.models[index].coverage);
    assert.deepEqual(model.customerValidation, capture.models[index].customerValidation);
    assert.ok(model.guidanceCoverage.every(a => a.status !== 'not reviewed'));
    assert.equal(model.contextualReview.areas.length, AREAS.length);
    assert.equal(model.contextualReview.areas.flatMap(a => a.observations).length, Object.values(REVIEW_TOPICS).flat().length);
    assert.equal(model.contextualReview.areas.find(a => a.areaId === 'answers').status, 'unavailable');
    assert.equal(model.contextualReview.areas.find(a => a.areaId === 'validation').status, 'requires owner validation');
    assert.deepEqual(model.contextualReview.questionCoverage.map(q => q.status),
      index === 0 ? ['unsupported', 'unsupported', 'unsupported', 'unsupported', 'unsupported', 'needs clarification']
        : ['mapped', 'mapped', 'mapped', 'mapped', 'unsupported', 'needs clarification']);
    for (const q of model.contextualReview.questionCoverage) {
      assert.deepEqual(Object.keys(q.explanation), ['summary', 'impact', 'action', 'validation']);
      for (const value of Object.values(q.explanation)) {
        assert.ok(value.trim());
      }
    }
    for (const area of model.contextualReview.areas) {
      for (const rec of area.recommendations) {
        assert.ok(rec.evidenceRefs.some(ref => ref !== 'context'));
        assert.ok(rec.documentationUrl.startsWith('https://learn.microsoft.com/'));
        assert.ok(html.includes(escapeHtml(rec.title)));
      }
    }
  }
  const changedEvidence = structuredClone(capture);
  changedEvidence.models[0].reviewEvidence[0].metadata.description = 'Different model';
  assert.throws(() => syntheticReview(changedEvidence), /Synthetic evidence changed/);
  const changedQuestions = structuredClone(capture);
  changedQuestions.context.questions[0].metric = 'Different requirement';
  assert.throws(() => syntheticReview(changedQuestions), /exact two fixture models and questions/);
  const fakeLive = structuredClone(capture);
  fakeLive.models[0].source = 'Fabric getDefinition (TMSL)';
  assert.throws(() => syntheticReview(fakeLive), /Synthetic evidence changed/);
  for (const scenario of robustScenarios()) {
    const folder = path.join(output, scenario.slug);
    assert.deepEqual(JSON.parse(await readFile(path.join(folder, 'model.bim'), 'utf8')), JSON.parse(scenario.parts['model.bim']));
    assert.deepEqual(JSON.parse(await readFile(path.join(folder, 'expected-review.json'), 'utf8')), scenario.expectations);
    await access(path.join(folder, 'Copilot', 'schema.json'));
    await access(path.join(folder, 'Copilot', 'Instructions', 'instructions.md'));
  }
  const repeated = spawnSync(process.execPath, [script, '--out', output], { encoding: 'utf8' });
  assert.notEqual(repeated.status, 0);
  assert.deepEqual(JSON.parse(await readFile(path.join(output, 'assessment.json'), 'utf8')), report);
});

test('service-desk scenario renders all friendly question states with a complete snapshot review', async t => {
  const dir = await temp(t), output = path.join(dir, 'service-desk');
  const script = path.join(here, 'render-synthetic.mjs');
  const run = spawnSync(process.execPath, [script, '--scenario', 'service-desk', '--out', output], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const scenario = serviceDeskScenario();
  const capture = JSON.parse(await readFile(path.join(output, 'capture.json'), 'utf8'));
  const report = JSON.parse(await readFile(path.join(output, 'assessment.json'), 'utf8'));
  const draft = JSON.parse(await readFile(path.join(output, 'review.json'), 'utf8'));
  assert.deepEqual(draft, serviceDeskReview(capture));
  assert.equal(report.models.length, 1);
  const m = report.models[0];
  assert.deepEqual(m.counts, { tables: 4, columns: 17, measures: 4, relationships: 4 });
  assert.deepEqual(m.findings.filter(f => f.result === 'issue detected').map(f => f.checkId),
    scenario.expectations.expectedAutomatedIssueIds);
  assert.equal(m.findings.filter(f => f.result === 'not applicable').length, 1);
  assert.deepEqual(m.contextualReview.questionCoverage.map(q => q.status), scenario.expectations.questionStatuses);
  assert.deepEqual(m.findings, capture.models[0].findings);
  assert.deepEqual(m.reviewEvidence, capture.models[0].reviewEvidence);
  assert.equal(m.contextualReview.areas.length, AREAS.length);
  assert.equal(m.contextualReview.areas.flatMap(a => a.observations).length, Object.values(REVIEW_TOPICS).flat().length);
  assert.equal(m.contextualReview.areas.flatMap(a => a.recommendations).length, 3);
  assert.ok(m.guidanceCoverage.every(a => a.status !== 'not reviewed'));
  const html = await readFile(path.join(output, 'index.html'), 'utf8');
  assert.ok(!html.includes('Questions the model should answer'));
  assert.equal((html.match(/class="coverage business-question"/g) ?? []).length, 0);
  assert.equal((html.match(/class="review-scope"/g) ?? []).length, 3);
  assert.equal((html.match(/class="question-chevron review-chevron" aria-hidden="true"><img /g) ?? []).length, 5);
  assert.ok(!html.includes('class="coverage category-coverage"'));
  assert.ok(!html.includes('class="question-chevron" aria-hidden="true">+'));
  assert.ok(html.includes('<div class="subsection-head"><h3 tabindex="-1">AI readiness review</h3></div>'));
  assert.ok(!html.includes('candidate model path was found'));
  assert.ok(!html.includes('Contextual review has not been performed'));
  assert.ok(!html.includes('does not include a plain-language action summary'));
  assert.ok(html.includes('No Fabric tenant was accessed.'));
  assert.deepEqual(JSON.parse(await readFile(path.join(output, 'service-desk', 'model.bim'), 'utf8')),
    JSON.parse(scenario.parts['model.bim']));
  assert.deepEqual(JSON.parse(await readFile(path.join(output, 'service-desk', 'questions.json'), 'utf8')), scenario.questions);
  assert.deepEqual(JSON.parse(await readFile(path.join(output, 'service-desk', 'expected-review.json'), 'utf8')), scenario.expectations);
  for (const change of [
    r => { r.models[0].source = 'Fabric getDefinition (TMSL)'; },
    r => { r.models[0].reviewEvidence[0].metadata.description = 'Different snapshot'; },
    r => { r.context.questions[0].question = 'Different question'; },
  ]) {
    const changed = structuredClone(capture);
    change(changed);
    assert.throws(() => serviceDeskReview(changed), /exact synthetic metadata snapshot/);
  }
  const repeated = spawnSync(process.execPath, [script, '--scenario', 'service-desk', '--out', output], { encoding: 'utf8' });
  assert.notEqual(repeated.status, 0);
  assert.deepEqual(JSON.parse(await readFile(path.join(output, 'assessment.json'), 'utf8')), report);
  const badOutput = path.join(dir, 'invalid');
  const invalid = spawnSync(process.execPath, [script, '--scenario', 'unknown', '--out', badOutput], { encoding: 'utf8' });
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /Scenario must be retail or service-desk/);
  await assert.rejects(() => access(badOutput), /ENOENT/);
});

test('DAX review examples preserve evidence and distinguish concerns from valid patterns', async t => {
  const dir = await temp(t), output = path.join(dir, 'dax-review');
  const run = spawnSync(process.execPath, [path.join(here, 'render-synthetic.mjs'), '--scenario', 'dax-review', '--out', output], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const capture = JSON.parse(await readFile(path.join(output, 'capture.json'), 'utf8'));
  const report = JSON.parse(await readFile(path.join(output, 'assessment.json'), 'utf8'));
  const draft = JSON.parse(await readFile(path.join(output, 'review.json'), 'utf8'));
  const scenarios = daxScenarios();
  assert.equal(report.models.length, 2);
  assert.deepEqual(report.models.map(m => m.name), [
    'Contoso Sales - REVIEW CHALLENGE SYNTHETIC METADATA',
    'Contoso Sales - BETTER PREPARED SYNTHETIC METADATA',
  ]);
  assert.deepEqual(draft.models, capture.models.map(m => daxModelReview(m, m.businessQuestions)));
  for (const [i, m] of report.models.entries()) {
    assert.deepEqual(m.findings, capture.models[i].findings);
    assert.deepEqual(m.reviewEvidence, capture.models[i].reviewEvidence);
    assert.deepEqual(m.findings.filter(f => f.result === 'issue detected').map(f => f.checkId),
      scenarios[i].expectations.expectedAutomatedIssueIds);
    assert.equal(result(m, '103').result, i ? 'no issue detected' : 'issue detected');
    assert.deepEqual(m.contextualReview.questionCoverage.map(q => q.status), scenarios[i].expectations.questionStatuses);
    assert.equal(m.contextualReview.areas.flatMap(a => a.recommendations).length, scenarios[i].expectations.recommendations);
    assert.equal(m.contextualReview.areas.length, AREAS.length);
    assert.ok(m.contextualReview.areas.some(a => a.status === 'requires owner validation'));
    const expression = name => m.reviewEvidence.find(e => e.kind === 'measure' && e.name === name).metadata.expression;
    assert.match(expression('Sales[Revenue in Hundreds]'), /\/ 100/);
    assert.match(expression('Sales[Active Product Revenue USD]'), /FILTER/);
    assert.match(expression('Sales[Margin %]'), i ? /DIVIDE/ : /\/ \[Revenue USD\]/);
    assert.match(expression('Sales[Rolling Revenue USD]'), i ? /-12, MONTH/ : /-11, MONTH/);
    assert.deepEqual(JSON.parse(await readFile(path.join(output, scenarios[i].slug, 'model.bim'), 'utf8')),
      JSON.parse(scenarios[i].parts['model.bim']));
  }
  const recommendations = report.models[0].contextualReview.areas.flatMap(a => a.recommendations);
  assert.deepEqual(recommendations.reduce((counts, rec) => ({ ...counts, [rec.category]: (counts[rec.category] ?? 0) + 1 }), {}),
    { dax: 3, 'semantic-model': 1, 'ai-readiness': 3 });
  for (const name of ['Sales[Margin %]', 'Sales[Active Product Revenue USD]', 'Sales[Rolling Revenue USD]', 'Sales Product',
    'Product[Category]', 'Returned model AI instructions', 'Returned AI schema (may be unsupported)']) {
    const ref = report.models[0].reviewEvidence.find(e => e.name === name).ref;
    assert.ok(recommendations.some(rec => rec.evidenceRefs.includes(ref)), name);
  }
  const html = await readFile(path.join(output, 'index.html'), 'utf8');
  assert.ok(html.includes('Review zero and blank denominator behavior'));
  assert.ok(html.includes('Preserve category filters for active-product revenue'));
  assert.ok(html.includes('Validate the rolling revenue window'));
  const firstModelHtml = html.split('<section class="model-section panel" id="model-1"')[0];
  for (const [category, title] of [
    ['ai-readiness', 'Correct margin-percentage guidance'],
    ['semantic-model', 'Review the product relationship filter direction'],
    ['dax', 'Review zero and blank denominator behavior'],
  ]) {
    const tail = firstModelHtml.split(`data-category="${category}"`)[1];
    const nextCategory = tail.indexOf('<details class="coverage business-question review-area recommendation-category"');
    const coverage = tail.indexOf('<details class="coverage assessment-validation"');
    const card = tail.slice(0, nextCategory < 0 ? coverage : nextCategory);
    assert.ok(card.includes(title));
    assert.match(card, /<p class="review-scope"><strong>Review scope:<\/strong>/);
    if (category === 'ai-readiness') assert.match(card, /metric and date instructions/);
    if (category === 'semantic-model') assert.match(card, /data grain and table roles/);
    if (category === 'dax') assert.match(card, /measure calculations and aggregation/);
    assert.equal(firstModelHtml.split(`<h4>${title}</h4>`).length - 1, 1);
  }
  assert.ok(html.includes('The review guidance covers AI readiness, semantic modeling and DAX; conclusions depend on the evidence available.'));
  assert.match(html, /id="ai-recommendation-value">7<\/span>/);
  assert.match(html, /id="model-0"[^>]+data-ai-recommendations="7"/);
  assert.match(html, /id="model-1"[^>]+data-ai-recommendations="0"/);
  assert.ok(html.includes('Model review issues'));
  assert.ok(!html.includes('Automated issues'));
  assert.ok(html.includes('Review scope:'));
  assert.ok(!html.includes('What was reviewed and what needs validation'));
  assert.equal(report.models[0].contextualReview.areas.find(a => a.areaId === 'architecture').status, 'reviewed with recommendations');
  assert.equal(report.models[1].contextualReview.areas.find(a => a.areaId === 'architecture').status, 'reviewed without recommendations');
  assert.match(firstModelHtml, /<details class="coverage assessment-validation"><summary><strong>Assessment-wide limitations and validation<\/strong>/);
  assert.equal((firstModelHtml.match(/<details class="coverage recommendation-evidence"><summary>Supporting evidence<\/summary>/g) ?? []).length, 7);
  const unavailable = structuredClone(report);
  for (const area of unavailable.models[0].contextualReview.areas) {
    area.status = 'unavailable';
    area.recommendations = [];
  }
  assert.match(render(unavailable), /id="ai-recommendation-value">Unavailable<\/span>/);
  const changed = structuredClone(capture.models[0]);
  changed.reviewEvidence.find(e => e.name === 'Sales[Margin %]').metadata.expression = 'DIVIDE([Profit USD], [Revenue USD])';
  assert.throws(() => daxModelReview(changed, changed.businessQuestions), /exact fictional snapshot/);
});

test('portfolio combines six models with isolated questions and complete reproducible reviews', async t => {
  const dir = await temp(t), output = path.join(dir, 'portfolio');
  const run = spawnSync(process.execPath, [path.join(here, 'render-synthetic.mjs'), '--scenario', 'portfolio', '--out', output], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const scenarios = [...robustScenarios(), serviceDeskScenario(), ...portfolioScenarios()];
  const capture = JSON.parse(await readFile(path.join(output, 'capture.json'), 'utf8'));
  const report = JSON.parse(await readFile(path.join(output, 'assessment.json'), 'utf8'));
  const draft = JSON.parse(await readFile(path.join(output, 'review.json'), 'utf8'));
  const manifest = JSON.parse(await readFile(path.join(output, 'demo-models.json'), 'utf8'));
  const html = await readFile(path.join(output, 'index.html'), 'utf8');
  const originalCapture = JSON.stringify(capture);
  const reattached = attachReview(capture, draft);
  assert.equal(JSON.stringify(capture), originalCapture);
  assert.deepEqual(reattached.models, report.models);
  assert.equal(report.models.length, 6);
  assert.deepEqual(report.rubric.daxGuidance, RUBRIC.daxGuidance);
  assert.deepEqual(capture.rubric.daxGuidance, RUBRIC.daxGuidance);
  assert.deepEqual(capture.rubric.aiGuidance, RUBRIC.aiGuidance);
  assert.deepEqual(report.contextualReviewGuidance, {
    aiGuidance: RUBRIC.aiGuidance, modelingGuidance: RUBRIC.modelingGuidance, daxGuidance: RUBRIC.daxGuidance,
  });
  const legacyCapture = structuredClone(capture);
  delete legacyCapture.rubric.aiGuidance;
  legacyCapture.rubric.daxGuidance = { revision: '03f3bfb5679991568f93c61184759722d7f60f0b',
    url: 'https://github.com/microsoft/skills-for-fabric/blob/03f3bfb5679991568f93c61184759722d7f60f0b/skills/semantic-model-authoring/references/dax-guidelines.md' };
  const legacyReviewed = attachReview(legacyCapture, draft);
  assert.deepEqual(legacyReviewed.rubric, legacyCapture.rubric);
  assert.deepEqual(legacyReviewed.contextualReviewGuidance, report.contextualReviewGuidance);
  assert.equal(new Set(report.models.map(m => m.id)).size, 6);
  assert.equal(report.scope.workspaceIds.length, 5);
  assert.deepEqual(report.context.questions, []);
  assert.equal(manifest.length, 6);
  assert.equal(report.models.flatMap(m => m.businessQuestions).length, 26);
  assert.equal((html.match(/class="coverage business-question"/g) ?? []).length, 0);
  assert.ok(html.includes('6 models available'));
  for (const [index, m] of report.models.entries()) {
    const scenario = scenarios[index];
    assert.equal(m.name, scenario.name);
    assert.deepEqual(m.businessQuestions, scenario.questions);
    assert.deepEqual(m.findings, capture.models[index].findings);
    assert.deepEqual(m.reviewEvidence, capture.models[index].reviewEvidence);
    assert.deepEqual(m.findings.filter(f => f.result === 'issue detected').map(f => f.checkId),
      scenario.expectations.expectedAutomatedIssueIds);
    assert.equal(m.contextualReview.areas.length, AREAS.length);
    assert.equal(m.contextualReview.areas.flatMap(a => a.observations).length, Object.values(REVIEW_TOPICS).flat().length);
    assert.equal(m.contextualReview.questionCoverage.length, scenario.questions.length);
    assert.ok(m.guidanceCoverage.every(a => a.status !== 'not reviewed'));
    const section = html.slice(html.indexOf(`<section class="model-section panel" id="model-${index}"`),
      index < 5 ? html.indexOf(`<section class="model-section panel" id="model-${index + 1}"`) : html.indexOf('<section class="panel report-guide"'));
    for (const q of m.contextualReview.questionCoverage) {
      assert.ok(scenario.questions.some(question => question.id === q.questionId));
      assert.ok(q.explanation, 'Optional question review remains in JSON.');
    }
    for (const other of scenarios.filter(s => s.slug !== scenario.slug && !s.slug.startsWith('retail'))) {
      for (const q of other.questions) assert.ok(!section.includes(escapeHtml(q.question)), 'No cross-model question leakage.');
    }
    assert.deepEqual(JSON.parse(await readFile(path.join(output, scenario.slug, 'model.bim'), 'utf8')),
      JSON.parse(scenario.parts['model.bim']));
    if (index >= 3) {
      assert.deepEqual(m.contextualReview.questionCoverage.map(q => q.status), scenario.expectations.questionStatuses);
      assert.equal(m.contextualReview.areas.flatMap(a => a.recommendations).length, scenario.expectations.recommendations);
      const authored = portfolioModelReview(capture.models[index], scenario.questions);
      assert.deepEqual(authored, draft.models[index]);
      for (const change of [
        changed => { changed.source = 'Fabric getDefinition (TMSL)'; },
        changed => { changed.reviewEvidence[0].metadata.description = 'Different metadata'; },
      ]) {
        const changed = structuredClone(capture.models[index]);
        change(changed);
        assert.throws(() => portfolioModelReview(changed, scenario.questions), /exact fictional snapshot/);
      }
      assert.throws(() => portfolioModelReview(capture.models[index], scenarios[2].questions), /exact fictional snapshot/);
    }
  }
  assert.equal(report.models[4].findings.filter(f => f.result === 'issue detected').length, 0);
  assert.ok(report.models[4].contextualReview.areas.some(a => a.recommendations.length));
  assert.ok(!html.includes('Contextual review has not been performed'));
  assert.ok(!html.includes('does not include a plain-language action summary'));
  const invalid = structuredClone(capture);
  invalid.models[3].businessQuestions = scenarios[4].questions;
  assert.throws(() => attachReview(invalid, draft), /business question/);
  invalid.models[3].businessQuestions = [];
  assert.throws(() => attachReview(invalid, draft), /Business questions/);
});

test('focused catalog emits only retained metadata checks, keeping their IDs', () => {
  const ids = ['103', '106', '201', '202', '203', '206', '301', '307', '308', '701', '702', '703', '704', '705', '706', '707'];
  assert.deepEqual(RULES.map(r => r.checkId), ids.map(id => `SM-AI-${id}`));
});

test('live definition, Copilot parts and object-level observations are collected', async () => {
  const payload = definition(await fixtureParts());
  const collection = await collectWorkspaces(api(async url =>
    url.includes('getDefinition') ? response(payload) : response({ value: [{ id: M, displayName: 'Contoso' }] })), [W]);
  const m = collection.models[0];
  const report = assess(m);
  assert.equal(m.captureStatus, 'SUCCESS');
  assert.equal(m.prep.instructionsPresent, true);
  assert.equal(report.counts.tables, 2);
  assert.equal(report.counts.measures, 2);
  assert.equal(result(report, '103').result, 'issue detected');
  assert.equal(result(report, '202').result, 'issue detected');
  assert.equal(result(report, '203').objects[0].name, 'Sales[Helper]');
  assert.equal(result(report, '307').objects[0].name, 'Sales[CustomerKey]');
  assert.ok(report.customerValidation.some(v => v.title === 'Ground-truth runtime evaluation'));
  assert.equal(report.gapStatus, 'Issues detected');
  assert.equal(report.configurationEvidence.length, 4);
  assert.ok(report.findings.every(f => f.result !== 'manual review'));
  assert.ok(report.reviewEvidence.some(e => e.kind === 'measure' && e.metadata.expression === 'SUM(Sales[Amount])'));
});

test('missing Prep parts are unavailable, never evidence of configuration failure', () => {
  const m = model();
  assert.equal(m.coverage[1].status, 'unavailable');
  const report = assess(m);
  for (const id of ['501', '203', '504', '506']) assert.equal(result(report, id), undefined);
  assert.ok(report.configurationEvidence.every(e => e.status === 'not returned'));
  assert.equal(report.findings.length, 15);
});

test('unsupported or corrupt Prep schemas do not clear AI scope checks', () => {
  const unknown = normalizeModel({ ...parts(), 'Copilot/schema.json': '{"tables":[],"$schema":"new-version"}' });
  const report = assess(unknown);
  assert.equal(result(report, '203'), undefined);
  assert.equal(report.configurationEvidence.find(e => e.key === 'ai-schema').status, 'unreadable');
  assert.match(report.configurationEvidence.find(e => e.key === 'ai-schema').detail, /unsupported/);
  const corrupt = normalizeModel({ ...parts(), 'Copilot/schema.json': '{broken}' });
  assert.equal(corrupt.captureStatus, 'PARTIAL');
  assert.equal(corrupt.prep.errors.length, 1);
  assert.equal(result(assess(corrupt), '203'), undefined);
  assert.equal(assess(corrupt).configurationEvidence.find(e => e.key === 'ai-schema').status, 'unreadable');
});

test('inactive relationships alone do not trigger relationship findings', () => {
  const m = model();
  m.model.relationships = [
    { name: 'Inactive', isActive: false, crossFilteringBehavior: 'oneDirection',
      fromCardinality: 'many', toCardinality: 'one' },
  ];
  const finding = result(assess(m), '103');
  assert.equal(finding.result, 'no issue detected');
  assert.deepEqual(finding.objects, []);
  assert.doesNotMatch(finding.evidence, /inactive/i);
});

test('unusual relationships remain flagged regardless of activity, without duplicates', () => {
  const m = model();
  m.model.relationships = [
    { name: 'Inactive', isActive: false },
    { name: 'Both', crossFilteringBehavior: 'bothDirections', isActive: false },
    { name: 'Many', fromCardinality: 'many', toCardinality: 'many', isActive: true },
    { name: 'Automatic', crossFilteringBehavior: 'automatic', isActive: false },
    { name: 'Multiple risks', crossFilteringBehavior: 'bothDirections', fromCardinality: 'many', toCardinality: 'many', isActive: false },
  ];
  const report = assess(m);
  assert.equal(result(report, '103').result, 'issue detected');
  assert.deepEqual(result(report, '103').objects.map(o => o.name), ['Both', 'Many', 'Automatic', 'Multiple risks']);
  assert.equal(result(report, '104'), undefined);
});

test('uncollected evidence and signoff are separate from metadata findings', () => {
  const m = model();
  m.governance = { configuredBy: 'owner@example.invalid', endorsement: 'Certified', sensitivityLabel: 'synthetic-label' };
  const report = assess(m);
  assert.equal(report.findings.length, 15);
  assert.equal(report.notAssessed.length, 3);
  assert.equal(report.optionalDiagnostics.length, 5);
  assert.equal(report.customerValidation.length, 7);
  assert.ok(report.customerValidation.every(v => v.status === 'pending customer validation'));
  const security = report.customerValidation.find(v => v.mandatory);
  assert.match(security.title, /security/i);
  assert.match(security.detail, /RLS\/OLS/);
  assert.match(security.detail, /representative consumer identities/);
  assert.match(report.customerValidation[0].evidence, /Certified/);
  assert.ok(!report.findings.some(f => /Scope and ownership|Security|Agent evaluation/.test(f.category)));
  assert.ok(report.findings.every(f => ['issue detected', 'no issue detected', 'not applicable'].includes(f.result)));
});

test('no issues detected is a narrow observation and never clears customer validation', () => {
  const m = model();
  m.model.tables[0].description = 'Sales transactions.';
  const report = assess(m);
  assert.equal(report.gapStatus, 'No issues detected by executed checks');
  assert.equal(report.findings.some(f => f.result === 'issue detected'), false);
  for (const id of ['201', '202', '206', '301']) assert.equal(result(report, id).result, 'no issue detected');
  assert.equal(report.customerValidation.find(v => v.mandatory).status, 'pending customer validation');
  assert.equal(result(report, '205'), undefined);
  assert.equal(result(report, '108'), undefined);
});

test('configuration presence and unreadability are separate from quality and findings', async () => {
  const fixtureInput = await fixtureParts();
  const configured = normalizeModel({
    ...fixtureInput,
    'Copilot/VerifiedAnswers/example.json': '{"triggerPrompts":["Sales?"]}',
  });
  const report = assess(configured);
  assert.ok(report.configurationEvidence.every(e => e.status === 'observed'));
  assert.equal(report.findings.length, 16);
  for (const id of ['501', '504', '506']) assert.equal(result(report, id), undefined);
  assert.ok(report.customerValidation.every(v => v.status === 'pending customer validation'));
  const corrupt = assess(normalizeModel({
    ...fixtureInput,
    'Copilot/VerifiedAnswers/example.json': '{broken}',
    'Copilot/Instructions/instructions.md': '',
  }));
  assert.equal(corrupt.configurationEvidence.find(e => e.key === 'verified-answers').status, 'unreadable');
  assert.equal(corrupt.configurationEvidence.find(e => e.key === 'prep-artifacts').status, 'unreadable');
  const instructions = corrupt.configurationEvidence.find(e => e.key === 'ai-instructions');
  assert.equal(instructions.status, 'observed');
  assert.match(instructions.detail, /empty/);
});

test('recognizable AI schema with no hidden selections clears only the exposure heuristic', () => {
  const m = normalizeModel({ ...parts(), 'Copilot/schema.json': JSON.stringify({
    $schema: 'https://developer.microsoft.com/json-schemas/fabric/item/semanticModel/copilot/schema/1.0.0/schema.json',
    tables: [{ name: 'Sales', visibility: 'Auto' }],
  }) });
  const report = assess(m);
  assert.equal(result(report, '203').result, 'no issue detected');
  assert.match(result(report, '203').evidence, /Auto\/omitted/);
});

test('empty measures and missing calculation descriptions remain actionable issues', () => {
  const m = model();
  m.model.tables[0].measures = [];
  m.model.tables[0].calculationGroup = { calculationItems: [{ name: 'YTD' }] };
  m.model.tables[0].columns[0].description = '';
  const report = assess(m);
  assert.equal(result(report, '301').result, 'issue detected');
  assert.equal(result(report, '308').result, 'issue detected');
  m.model.tables[0].description = 'Time calculations.';
  m.model.tables[0].calculationGroup.calculationItems[0].description = 'Year to date.';
  assert.equal(result(assess(m), '308').result, 'issue detected');
  m.model.tables[0].columns[0].description = 'Use Current or YTD with the selected measure.';
  assert.equal(result(assess(m), '308').result, 'no issue detected');
});

test('empty and invalid model definitions stop, not pass', () => {
  assert.throws(() => normalizeModel({ 'model.bim': '{}' }), /Expected a TMSL/);
  assert.throws(() => normalizeModel({ 'model.bim': '{"model":{"tables":[]}}' }), /nonempty/);
  const invalid = baseModel(); invalid.model.tables.push({ name: 'sales' });
  assert.throws(() => normalizeModel({ 'model.bim': JSON.stringify(invalid) }), /Duplicate/);
  const broken = baseModel();
  broken.model.relationships = [{ name: 'Broken', fromTable: 'Sales', fromColumn: 'Amount', toTable: 'Missing', toColumn: 'Id' }];
  assert.throws(() => normalizeModel({ 'model.bim': JSON.stringify(broken) }), /absent table/);
});

test('multiline model descriptions are normalized for assessment without changing DAX', () => {
  const raw = baseModel();
  raw.model.description = ['Model line one', 'Model line two'];
  const table = raw.model.tables[0];
  table.description = ['Sales', 'by order'];
  table.columns[0].description = ['Amount', 'in USD'];
  table.measures[0].description = ['Total', '', 'in USD'];
  table.measures[0].expression = ['SUM(', "'Sales'[Amount])"];
  table.hierarchies = [{ name: 'Hierarchy', description: ['Drill', 'path'], levels: [{ column: 'Amount', description: ['Level', 'description'] }] }];
  table.calculationGroup = { calculationItems: [{ name: 'Current', description: ['Current', 'period'], expression: 'SELECTEDMEASURE()' }] };
  const captured = normalizeModel({ 'model.bim': JSON.stringify(raw) }, { name: 'Sales', source: 'synthetic definition' });
  assert.equal(captured.model.description, 'Model line one\nModel line two');
  assert.equal(captured.model.tables[0].description, 'Sales\nby order');
  assert.equal(captured.model.tables[0].columns[0].description, 'Amount\nin USD');
  assert.equal(captured.model.tables[0].measures[0].description, 'Total\n\nin USD');
  assert.equal(captured.model.tables[0].hierarchies[0].levels[0].description, 'Level\ndescription');
  assert.equal(captured.model.tables[0].calculationGroup.calculationItems[0].description, 'Current\nperiod');
  assert.deepEqual(captured.model.tables[0].measures[0].expression, table.measures[0].expression);
  const assessed = assess(captured);
  assert.equal(result(assessed, '202').result, 'no issue detected');
  assert.equal(assessed.reviewEvidence.find(item => item.kind === 'measure').metadata.description, 'Total\n\nin USD');
  assert.equal(assessed.reviewEvidence.find(item => item.kind === 'table').metadata.calculationItems[0].description, 'Current\nperiod');
  for (const invalid of [[1], ['text', null], { text: 'description' }, 1]) {
    const bad = baseModel();
    bad.model.tables[0].description = invalid;
    assert.throws(() => normalizeModel({ 'model.bim': JSON.stringify(bad) }), /descriptions must/);
  }
});

test('TMSL createOrReplace wrapper is accepted', () => {
  const wrapped = { createOrReplace: { database: baseModel() } };
  assert.equal(normalizeModel({ 'model.bim': JSON.stringify(wrapped) }).model.tables[0].name, 'Sales');
});

test('live collection fails explicitly when the requested TMSL definition is absent', async () => {
  const output = await collectWorkspaces({
    list: async () => [{ id: M, displayName: 'Sales' }],
    definition: async () => definition({ 'definition/model.tmdl': 'model Model' }),
  }, [W]);
  assert.equal(output.models[0].captureStatus, 'FAILED');
  assert.match(output.models[0].error, /Expected model.bim/);
  assert.deepEqual(output.models[0].findings, []);
});

test('definition payloads reject traversal, duplicate paths and malformed encoding', () => {
  assert.deepEqual(decodeParts(definition(parts())), parts());
  for (const name of ['../model.bim', '/model.bim', 'C:\\model.bim', 'definition/../model.bim']) {
    assert.throws(() => decodeParts(definition({ [name]: '{}' })), /unsafe/);
  }
  const duplicate = definition(parts()); duplicate.definition.parts.push(duplicate.definition.parts[0]);
  assert.throws(() => decodeParts(duplicate), /Duplicate/);
  const bad = definition(parts()); bad.definition.parts[0].payload = '%%%';
  assert.throws(() => decodeParts(bad), /invalid/);
});

test('credential screen rejects likely secrets without echoing them', () => {
  const secret = 'not-a-real-password-12345';
  assert.throws(() => screenCredentials(`password=${secret}`, 'model.bim'), error => {
    assert.match(error.message, /model.bim:1/);
    assert.ok(!error.message.includes(secret));
    return true;
  });
});

test('generated JSON artifact reader rejects directories and does not walk sibling files', async t => {
  const dir = await temp(t);
  await writeFile(path.join(dir, 'model.bim'), JSON.stringify(baseModel()));
  await mkdir(path.join(dir, '.pbi'));
  await writeFile(path.join(dir, '.pbi', 'cache.abf'), 'password=not-a-real-secret');
  assert.equal(await readText(path.join(dir, 'model.bim')), JSON.stringify(baseModel()));
  await assert.rejects(() => readText(dir), /regular file/);
});

test('API pagination uses exact scope and does not lose later models', async () => {
  const calls = [];
  const client = api(async url => {
    calls.push(url);
    return calls.length === 1 ? response({ value: [{ id: M }], continuationToken: 'next+page' }) : response({ value: [{ id: O }] });
  });
  const rows = await client.list(`https://api.fabric.microsoft.com/v1/workspaces/${W}/semanticModels`);
  assert.equal(rows.length, 2);
  assert.ok(calls[1].includes('continuationToken=next%2Bpage'));
});

test('API rejects off-origin URLs, scope-changing pages and redirects', async () => {
  let tokenCalls = 0;
  const client = new ApiClient({ token: async () => { tokenCalls++; return 'test'; },
    fetchImpl: async () => response({ value: [], continuationUri: 'https://api.fabric.microsoft.com/v1/workspaces/other/items' }) });
  await assert.rejects(() => client.request('GET', 'https://example.com/v1/items'), /Rejected API URL/);
  assert.equal(tokenCalls, 0);
  await assert.rejects(() => client.list(`https://api.fabric.microsoft.com/v1/workspaces/${W}/semanticModels`), /scope/);
  const redirect = api(async () => new Response('', { status: 302, headers: { Location: 'https://example.com' } }));
  await assert.rejects(() => redirect.request('GET', 'https://api.fabric.microsoft.com/v1/workspaces'), /HTTP 302/);
});

test('API never exposes write operations beyond metadata-read POSTs', async () => {
  const client = api(async () => response({}));
  await assert.rejects(() => client.request('PATCH', 'https://api.fabric.microsoft.com/v1/workspaces'), /metadata-read/);
  await assert.rejects(() => client.request('POST', 'https://api.fabric.microsoft.com/v1/workspaces'), /metadata-read/);
});

test('429 retry honors Retry-After and uses correct token audience', async () => {
  const waits = [], origins = [];
  let count = 0;
  const client = new ApiClient({
    token: async origin => { origins.push(origin); return 'test'; },
    wait: async delay => { waits.push(delay); },
    fetchImpl: async () => ++count === 1 ? response({}, 429, { 'Retry-After': '3' }) : response({ value: [] }),
  });
  await client.list('https://api.fabric.microsoft.com/v1/workspaces');
  assert.deepEqual(waits, [3000]);
  assert.ok(origins.every(origin => origin === 'https://api.fabric.microsoft.com'));
  assert.equal(retryDelay('Thu, 01 Jan 1970 00:00:10 GMT', 0, 1000), 9000);
});

test('long-running definition operation polls and retrieves result', async () => {
  const calls = [];
  const client = api(async (url, options) => {
    calls.push([url, options.method]);
    if (calls.length === 1) return response({}, 202, { Location: `https://api.fabric.microsoft.com/v1/operations/${O}`, 'Retry-After': '0' });
    if (calls.length === 2) return response({ status: 'Running' });
    if (calls.length === 3) return response({ status: 'Succeeded' });
    return response(definition(parts()));
  });
  const output = await client.definition(W, M);
  assert.ok(output.definition.parts.length);
  assert.ok(calls.at(-1)[0].endsWith('/result'));
  assert.ok(calls[0][0].endsWith('format=TMSL'));
});

test('regional definition polling locations use only the approved Fabric host and audience', async () => {
  const calls = [], origins = [], waits = [];
  const client = new ApiClient({
    token: async origin => { origins.push(origin); return 'synthetic-only-token'; },
    wait: async delay => { waits.push(delay); },
    fetchImpl: async (url, options) => {
      calls.push([url, options.method]);
      assert.equal(options.redirect, 'manual');
      if (calls.length === 1) return new Response(null, { status: 202, headers: {
        Location: `https://wabi-us-east2-redirect.analysis.windows.net/v1/operations/${O}`,
        'Retry-After': '3',
      } });
      if (calls.length === 2) return response({ status: 'Running' }, 200, { 'Retry-After': '1' });
      if (calls.length === 3) return response({ status: 'Succeeded' });
      return response(definition(parts()));
    },
  });
  assert.ok((await client.definition(W, M)).definition);
  assert.deepEqual(calls, [
    [`https://api.fabric.microsoft.com/v1/workspaces/${W}/semanticModels/${M}/getDefinition?format=TMSL`, 'POST'],
    [`https://api.fabric.microsoft.com/v1/operations/${O}`, 'GET'],
    [`https://api.fabric.microsoft.com/v1/operations/${O}`, 'GET'],
    [`https://api.fabric.microsoft.com/v1/operations/${O}/result`, 'GET'],
  ]);
  assert.deepEqual(origins, Array(4).fill('https://api.fabric.microsoft.com'));
  assert.deepEqual(waits, [3000, 1000]);
  await assert.rejects(() => client.request('GET',
    `https://wabi-us-east2-redirect.analysis.windows.net/v1/operations/${O}`), /Rejected/);
  assert.equal(origins.length, 4);
});

test('definition polling rejects untrusted or malformed locations before further requests', async () => {
  const regional = `https://wabi-us-east2-redirect.analysis.windows.net/v1/operations/${O}`;
  const locations = [
    'not a URL',
    regional.replace('https:', 'http:'),
    regional.replace('/v1/', ':8443/v1/'),
    regional.replace('https://', 'https://user:password@'),
    regional.replace('.windows.net', '.windows.net.example.com'),
    regional.replace('wabi-us-east2-redirect', 'untrusted'),
    regional.replace(`/operations/${O}`, `/workspaces/${O}`),
    regional.replace(O, '-'.repeat(36)),
    `${regional}/result`,
    `${regional}?token=sensitive`,
    `${regional}#fragment`,
    `https://api.fabric.microsoft.com/v1/operations/${'-'.repeat(36)}`,
  ];
  for (const location of locations) {
    let requests = 0, tokenCalls = 0;
    const client = new ApiClient({
      token: async () => { tokenCalls++; return 'synthetic-only-token'; },
      wait: async () => {},
      fetchImpl: async () => { requests++; return response({}, 202, { Location: location }); },
    });
    await assert.rejects(() => client.definition(W, M),
      error => error instanceof CollectionError && /Rejected|unexpected polling/.test(error.message));
    assert.equal(requests, 1, location);
    assert.equal(tokenCalls, 1, location);
  }
});

test('header-only 202 definition response is valid and pollable', async () => {
  let count = 0;
  const client = api(async () => {
    if (++count === 1) return new Response(null, { status: 202, headers: { Location: `https://api.fabric.microsoft.com/v1/operations/${O}`, 'Retry-After': '0' } });
    if (count === 2) return response({ status: 'Succeeded' });
    return response(definition(parts()));
  });
  assert.ok((await client.definition(W, M)).definition);
});

test('Azure CLI token handling binds tenant, caches audiences and suppresses auth output', async () => {
  const calls = [];
  const provider = azureTokenProvider(W, (file, args) => {
    calls.push([file, args]);
    return JSON.stringify({ tenant: W, accessToken: 'synthetic-only-token', expires_on: Math.floor(Date.now() / 1000) + 3600 });
  });
  await provider('https://api.fabric.microsoft.com');
  await provider('https://api.fabric.microsoft.com');
  await provider('https://api.powerbi.com');
  assert.equal(calls.length, 2);
  assert.ok(JSON.stringify(calls[1]).includes('https://analysis.windows.net/powerbi/api'));
  const mismatch = azureTokenProvider(W, () => JSON.stringify({ tenant: M, accessToken: 'other-tenant' }));
  await assert.rejects(() => mismatch('https://api.fabric.microsoft.com'), /different tenant/);
  const denied = azureTokenProvider(W, () => { throw new Error('sensitive CLI error output'); });
  await assert.rejects(() => denied('https://api.fabric.microsoft.com'), error => !error.message.includes('sensitive CLI') && /authentication failed/.test(error.message));
});

test('definition failures, malformed polling URL and timeout are explicit', async () => {
  const bad = api(async () => response({}, 202, { Location: 'https://example.com' }));
  await assert.rejects(() => bad.definition(W, M), /Rejected/);
  let count = 0;
  const failed = api(async () => ++count === 1
    ? response({}, 202, { Location: `https://api.fabric.microsoft.com/v1/operations/${O}`, 'Retry-After': '0' })
    : response({ status: 'Failed', error: { message: 'Sensitive content' } }));
  await assert.rejects(() => failed.definition(W, M), error => !error.message.includes('Sensitive content') && /failed/.test(error.message));
  const timeout = api(async () => response({}, 429, { 'Retry-After': '99999' }));
  await assert.rejects(() => timeout.definition(W, M), /deadline/);
});

test('workspace failures, failed definitions and filtered models remain visible', async () => {
  const fake = {
    list: async () => [{ id: M, displayName: 'Sales' }],
    definition: async () => { throw new CollectionError('HTTP 403 during metadata collection.'); },
  };
  const collected = await collectWorkspaces(fake, [W], [M, O]);
  assert.equal(collected.models.length, 2);
  assert.ok(collected.models.every(m => m.captureStatus === 'FAILED'));
  assert.equal(collected.inventory.length, 1);
  const inaccessible = await collectWorkspaces({ list: async () => { throw new CollectionError('Denied'); } }, [W]);
  assert.equal(inaccessible.errors.length, 1);
  await assert.rejects(() => collectWorkspaces(fake, [W, O], [M]), /exactly one/);
});

test('admin discovery inventories only, batches workspaces and never gets definitions', async () => {
  const calls = [];
  const client = api(async (url, options) => {
    calls.push([url, options]);
    if (url.endsWith('getInfo')) return response({ id: O }, 202);
    if (url.includes('scanStatus')) return response({ status: 'Succeeded' });
    return response({ workspaces: [{ id: W, name: 'Contoso', datasets: [{ id: M, name: 'Sales', configuredBy: 'owner@example.invalid' }] }] });
  });
  const output = await discover(client, [W]);
  assert.equal(output.models.length, 1);
  assert.equal(output.errors.length, 0);
  assert.equal(output.models[0].workspaceId, W);
  assert.ok(!calls.some(([url]) => url.includes('getDefinition')));
  await assert.rejects(() => discover(client, []), /Choose workspace/);
  await assert.rejects(() => discover(client, [W], true), /Choose workspace/);
});

test('admin discovery uses batches of at most 100 and inventories all 101 requested workspaces', async () => {
  const ids = Array.from({ length: 101 }, (_, i) => `00000000-0000-0000-0000-${String(i + 100).padStart(12, '0')}`);
  const batches = [];
  let batch;
  const client = api(async (url, options) => {
    if (url.endsWith('getInfo')) {
      batch = JSON.parse(options.body).workspaces;
      batches.push(batch);
      return response({ id: O }, 202);
    }
    if (url.includes('scanStatus')) return response({ status: 'Succeeded' });
    return response({ workspaces: batch.map(id => ({ id, datasets: [] })) });
  });
  const inventory = await discover(client, ids);
  assert.deepEqual(batches.map(b => b.length), [100, 1]);
  assert.equal(inventory.workspaces.length, 101);
  assert.equal(inventory.errors.length, 0);
});

test('all-workspaces discovery obtains inventory without including personal or inactive workspaces', async () => {
  const calls = [];
  const client = api(async url => {
    calls.push(url);
    if (url.includes('/modified?')) return response([{ id: W }]);
    if (url.endsWith('getInfo')) return response({ id: O }, 202);
    if (url.includes('scanStatus')) return response({ status: 'Succeeded' });
    return response({ workspaces: [{ id: W, datasets: [{ id: M, name: 'Sales' }] }] });
  });
  const output = await discover(client, [], true);
  assert.equal(output.models.length, 1);
  assert.ok(calls[0].includes('excludePersonalWorkspaces=true'));
  assert.ok(calls[0].includes('excludeInActiveWorkspaces=true'));
});

test('retry budget is bounded even when the API keeps returning 429', async () => {
  let calls = 0;
  const client = api(async () => { calls++; return response({}, 429, { 'Retry-After': '0' }); });
  await assert.rejects(() => client.list('https://api.fabric.microsoft.com/v1/workspaces'), /HTTP 429/);
  assert.equal(calls, 4);
});

test('successful scoped collection assesses every selected model and ignores unselected definitions', async () => {
  const fetched = [];
  const client = {
    list: async () => [{ id: M, displayName: 'Sales' }, { id: O, displayName: 'Excluded' }],
    definition: async (_, id) => { fetched.push(id); return definition(parts()); },
  };
  const output = await collectWorkspaces(client, [W], [M]);
  assert.deepEqual(fetched, [M]);
  assert.equal(output.inventory.length, 2);
  assert.equal(output.inventory.filter(m => !m.selected).length, 1);
  assert.equal(output.models.length, 1);
  assert.equal(output.models[0].captureStatus, 'SUCCESS');
  assert.equal(output.errors.length, 0);
});

test('admin discovery fails closed on omitted workspaces', async () => {
  const client = api(async url => {
    if (url.endsWith('getInfo')) return response({ id: O }, 202);
    if (url.includes('scanStatus')) return response({ status: 'Succeeded' });
    return response({ workspaces: [] });
  });
  const output = await discover(client, [W]);
  assert.equal(output.errors[0].scope, W);
});

test('model scope requires valid UUIDs', () => {
  assert.throws(() => uuid('not-a-guid', 'Model'), /UUID/);
});

test('HTML is standalone, escapes metadata and makes no network requests', () => {
  const m = model(); m.name = '</script><img src=x onerror=alert(1)>';
  m.governance = { endorsement: '<img src=x>' };
  const report = { schemaVersion: '3.0', engineVersion: 'test', collectedAt: 'test', mode: 'scan', context: {}, errors: [], inventory: [{ id: M }], models: [assess(m)] };
  report.models[0].reviewEvidence[0].metadata.description += ' <script>untrusted</script>';
  const html = render(report);
  assert.ok(html.includes('&lt;/script&gt;&lt;img'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!/<script[^>]+src=|<link\b|\bfetch\(|XMLHttpRequest/.test(html));
  const images = [...html.matchAll(/<img\b[^>]*>/g)].map(match => match[0]);
  assert.equal(images.length, 7 + report.models[0].findings.length);
  assert.equal((html.match(/class="chevron" aria-hidden="true"><img/g) ?? []).length, report.models[0].findings.length);
  for (const image of images.slice(2)) assert.match(image, /alt=""/);
  assert.match(images[0], /class="fabric-logo"/);
  assert.match(images[0], /alt="Microsoft Fabric"/);
  assert.match(images[1], /class="readiness-logo"/);
  for (const image of images) assert.match(image, /src="data:image\/png;base64,[A-Za-z0-9+/=]+"/);
  assert.match(images[1], /alt=""/);
  assert.match(html, /<div class="hero-banner"><h1><span class="title-lockup"><img class="readiness-logo"[^>]+><b>Semantic Model<br>AI Readiness<\/b><\/span><\/h1>/);
  assert.match(html.split('<main')[0], /<div class="topbar"><div class="brand"><span class="fabric-logo-wrap"><img class="fabric-logo"/);
  assert.ok(!html.includes('microsoft-logo'));
  assert.ok(html.includes('img-src data:'));
  assert.ok(html.includes('For Microsoft Fabric &middot; Independent accelerator'));
  assert.ok(!html.includes('Target agent'));
  assert.ok(!html.includes('<strong>Domain</strong>'));
  assert.ok(html.includes('SEMANTIC MODEL ASSESSMENT'));
  assert.ok(!html.includes('DATA AGENT ASSESSMENT'));
  assert.ok(!html.includes('Explore metadata gaps'));
  assert.ok(!html.includes('before your Data Agent pilot'));
  assert.ok(html.includes("connect-src 'none'"));
  assert.equal((html.match(/<script>/g) ?? []).length, 1);
  assert.equal((html.match(/<details class="finding"[^>]+data-result=/g) ?? []).length, 15);
  assert.ok(!html.includes('mandatory signoff'));
  assert.ok(!html.includes('Status: pending customer validation'));
  assert.ok(html.includes('These are suggested actions, not additional problems found or checks already completed.'));
  assert.ok(html.includes('Test AI answers against trusted results'));
  assert.ok(!html.includes('>Not tested</span>'));
  assert.ok(html.includes('&lt;img src=x&gt;'));
  const scopeStart = html.indexOf('<details class="coverage report-scope">');
  assert.ok(html.indexOf('aria-label="Model summary"') < scopeStart);
  assert.ok(scopeStart < html.indexOf('<h3 tabindex="-1">Semantic model definition and AI schema checks'));
  assert.ok(html.indexOf('Other checks to consider') > html.indexOf('<h3 tabindex="-1">Additional recommendations'));
  assert.ok(!html.includes('<details class="coverage report-scope" open'));
  assert.ok(html.includes("<strong>What we could and couldn't review for this model</strong>"));
  assert.ok(html.includes('See what information was available for this model and what still needs checking.'));
  assert.ok(!html.includes("What this report can and can't tell you"));
  assert.ok(html.includes('class="scope-expand">Click to expand'));
  assert.ok(html.includes('class="scope-collapse">Click to collapse'));
  for (const label of ['Information we could read', "What we didn't check", 'Other checks to consider',
    'They have not been run as part of this review.']) assert.ok(html.includes(label), label);
  for (const label of ['<h3>Evidence limitations', '<summary>Collection coverage', '<summary>Not assessed',
    '<summary>Optional diagnostics']) assert.ok(!html.includes(label), label);
  assert.ok(!html.includes('<option>fail</option>'));
  assert.ok(!html.includes('manual review'));
  assert.ok(html.includes('&lt;script&gt;untrusted&lt;/script&gt;'));
  assert.ok(!html.includes('<h3>Configuration evidence'));
  assert.ok(html.indexOf('<h3 tabindex="-1">Semantic model definition and AI schema checks') < html.indexOf('<h3 tabindex="-1">AI readiness review'));
  assert.ok(html.includes('16 items reviewed') || html.includes('15 items reviewed'));
  assert.ok(!html.includes('<h3>Automated checks'));
  assert.ok(!html.includes('Evidence, not certification.'));
  assert.ok(!html.includes('Search results'));
  assert.ok(html.indexOf('<h3 tabindex="-1">AI readiness review') < html.indexOf('<h3 tabindex="-1">Additional recommendations'));
  assert.equal(report.models[0].configurationEvidence.length, 4);
  assert.ok(!html.includes('Blocking gaps found'));
  assert.ok(!/SM-AI-(?:104|108|205|401|502|602|604)/.test(html));
  assert.equal((html.match(/<span>Resolved AI schema dependencies/g) ?? []).length, 1);
});

test('dashboard cards have accessible expandable evidence, unique targets and model selection without result filters', async () => {
  const first = assess(normalizeModel(await fixtureParts(), { name: 'Sales & Finance', workspaceId: W }));
  const second = assess(model());
  const report = { schemaVersion: '3.0', engineVersion: 'test', collectedAt: 'test', mode: 'scan', context: {},
    errors: [], inventory: [{ id: M }, { id: O }], models: [first, second] };
  const html = render(report);
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(ids.length, new Set(ids).size);
  for (const match of html.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(match[1]), `Missing target: ${match[1]}`);
  assert.equal((html.match(/class="metric(?: |")/g) ?? []).length, 5);
  assert.match(html, /id="ai-recommendation-value">Not reviewed<\/span>/);
  assert.equal((html.match(/<button type="button" class="metric[^"]* summary-card" data-summary=/g) ?? []).length, 5);
  for (const target of ['capture', 'issues', 'ai-review', 'clear', 'followups']) assert.ok(html.includes(`data-summary="${target}"`));
  assert.equal((html.match(/<button type="button" class="model-stat[^"]*" data-model-stat=/g) ?? []).length, 10);
  for (const target of ['table', 'measure', 'issues', 'ai-review', 'followups']) assert.ok(html.includes(`data-model-stat="${target}"`));
  assert.match(html, /aria-expanded="false" aria-controls="model-0-tables"/);
  assert.match(html, /id="model-0-measures" data-object-list="measure" hidden/);
  assert.match(html, /id="model-1-measures" data-object-list="measure" hidden/);
  assert.ok(html.includes("section.querySelectorAll('.model-stat[aria-expanded]')"));
  assert.ok(html.includes('card.disabled=!summaryTarget(card.dataset.summary,section)'));
  assert.ok(html.includes("target.focus({preventScroll:true});target.scrollIntoView({block:'start'})"));
  assert.match(html, /data-ai-recommendations="Not reviewed"/);
  assert.equal((html.match(/class="config-card"/g) ?? []).length, 0);
  assert.equal(first.configurationEvidence.length, 4);
  assert.equal(second.configurationEvidence.length, 4);
  assert.equal((html.match(/<details class="finding"/g) ?? []).length, first.findings.length + second.findings.length);
  assert.ok(html.includes('id="model"'));
  assert.equal((html.match(/class="map-launch" target="_blank" rel="noopener noreferrer"/g) ?? []).length, 2);
  assert.ok(html.includes('href="?map=0"'));
  assert.ok(html.includes('href="?map=1"'));
  assert.ok(html.includes('Open model map in new tab'));
  assert.ok(html.includes('If Fabric returns a usable saved diagram with positions for every table, the map follows those positions.'));
  assert.ok(html.includes('Otherwise, the report arranges tables automatically, which may look different from Fabric.'));
  assert.ok(!html.includes('The layout places the most-connected table near the center'));
  assert.ok(html.includes('for="model">Semantic model'));
  assert.ok(!html.includes('Model inventory'));
  assert.ok(!html.includes('run-inventory'));
  assert.ok(html.indexOf('class="toolbar model-picker"') < html.indexOf('class="summary-grid"'));
  assert.ok(html.indexOf('class="summary-grid"') < html.indexOf('class="model-structure panel"'));
  assert.ok(html.indexOf('class="model-structure panel"') < html.indexOf('id="issues"'));
  assert.match(html, /class="model-structure panel" data-map-model="0">/);
  assert.match(html, /class="model-structure panel" data-map-model="1" hidden>/);
  assert.ok(html.includes('map.dataset.mapModel!==model.value'));
  assert.ok(html.includes("map.dataset.mapModel === requested"));
  assert.ok(html.includes("map?.querySelectorAll('details')"));
  for (const removed of ['id="search"', 'id="result"', 'id="matches"', 'id="filter-storage"',
    'class="check-filters-slot"', 'Search results', 'results shown']) assert.ok(!html.includes(removed), removed);
  assert.ok(!html.includes('All models</option>'));
  assert.match(html, /id="model-0"[^>]*data-model="0"[^>]*>/);
  assert.match(html, /id="model-1"[^>]*data-model="1"[^>]* hidden>/);
  assert.ok(html.includes('data-priority-model="0"'));
  assert.ok(html.includes('Selected model capture'));
  assert.ok(html.includes('section.dataset.model!==model.value'));
  assert.ok(html.includes("section?.querySelectorAll('details')"));
  assert.ok(html.includes('.model-picker{display:none!important}'));
  assert.ok(html.includes('beforeprint'));
  assert.ok(html.includes('afterprint'));
  assert.ok(html.includes('@media(max-width:560px)'));
  assert.ok(html.includes('--teal:#0f6f6a'));
  assert.ok(html.includes('--mint:#8ee9c9'));
  assert.ok(html.includes('--mint-border:#20c997'));
  assert.ok(html.includes('background:#f3f7f5'));
  assert.ok(html.includes('linear-gradient(135deg,var(--teal) 0%,var(--mint-border) 55%,var(--mint) 100%)'));
  assert.ok(html.includes('class="hero-banner"'));
  assert.ok(html.includes('border-left:4px solid var(--teal)'));
  assert.equal(escapeHtml(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;');
});

test('workspace selector groups models by identity and narrows the model choices', () => {
  const first = assess(model());
  const models = [
    { ...first, name: 'Same model', workspaceId: W },
    { ...first, name: 'Second model', workspaceId: W },
    { ...first, name: 'Same model', workspaceId: O },
    { ...first, name: 'Legacy model', workspaceId: undefined },
    { ...first, name: 'Another legacy model', workspaceId: '' },
  ];
  const report = { schemaVersion: '4.0', engineVersion: 'test', collectedAt: 'test', mode: 'scan',
    context: {}, errors: [], inventory: [], workspaces: [{ id: W, name: '<Workspace & one>' }], models };
  const html = render(report);
  assert.match(html, /for="workspace">Workspace<select id="workspace"><option value="">All workspaces<\/option>/);
  assert.ok(html.includes(`&lt;Workspace &amp; one&gt; (${W})`));
  assert.ok(html.includes(`Same model &mdash; &lt;Workspace &amp; one&gt; (${W})`));
  assert.ok(html.includes(`<option value="1">${O}</option>`));
  assert.ok(html.includes('<option value="2">Unknown workspace</option>'));
  const optionMarkup = html.match(/<select id="model">([\s\S]*?)<\/select>/)[1];
  const options = [...optionMarkup.matchAll(/<option value="(\d+)" data-workspace="(\d+)">/g)]
    .map(([, value, workspace]) => ({ value, dataset: { workspace } }));
  assert.deepEqual(options.map(o => o.dataset.workspace), ['0', '0', '1', '2', '2']);

  const workspace = { value: '' };
  const modelSelect = {
    value: '1', options, disabled: false,
    replaceChildren(...children) { this.options = children; this.value = children[0]?.value ?? ''; },
  };
  const count = {};
  const code = html.match(/function filterModels\(\)\{[^\n]+\}/)[0];
  const filter = runInNewContext(`${code}; filterModels`, {
    workspace, model: modelSelect, modelOptions: options, document: { getElementById: () => count },
  });
  workspace.value = '0'; filter();
  assert.deepEqual(modelSelect.options.map(o => o.value), ['0', '1']);
  assert.equal(modelSelect.value, '1');
  workspace.value = '1'; filter();
  assert.deepEqual(modelSelect.options.map(o => o.value), ['2']);
  assert.equal(modelSelect.value, '2');
  workspace.value = '2'; filter();
  assert.deepEqual(modelSelect.options.map(o => o.value), ['3', '4']);
  assert.equal(modelSelect.value, '3');
  workspace.value = ''; filter();
  assert.deepEqual(modelSelect.options.map(o => o.value), ['0', '1', '2', '3', '4']);
  assert.equal(modelSelect.value, '3');
  assert.match(count.textContent, /^5 models available/);

  const empty = render({ ...report, models: [] });
  assert.match(empty, /id="workspace" disabled/);
  assert.match(empty, /id="model" disabled/);
  const single = render({ ...report, models: [models[0]] });
  assert.match(single, /data-workspace="0"/);
});

test('workspace names are collected only for scoped workspaces and failures remain explicit', async () => {
  const calls = [];
  const client = api(async url => {
    calls.push(url);
    if (url.endsWith(W)) return response({ id: W, displayName: '  Finance & Sales  ' });
    return response({}, 403);
  });
  const workspaces = await collectWorkspaceNames(client, [W, W, O]);
  assert.deepEqual(workspaces[0], { id: W, name: 'Finance & Sales' });
  assert.match(workspaces[1].nameError, /HTTP 403/);
  assert.deepEqual(calls, [
    `https://api.fabric.microsoft.com/v1/workspaces/${W}`,
    `https://api.fabric.microsoft.com/v1/workspaces/${O}`,
  ]);
  for (const data of [{ id: O, displayName: 'Wrong workspace' }, { id: W, displayName: '  ' }]) {
    const [workspace] = await collectWorkspaceNames(api(async () => response(data)), [W]);
    assert.match(workspace.nameError, /missing name or mismatched workspace ID/);
    assert.equal(workspace.name, undefined);
  }
});

test('report guide explains sections and statuses with accessible offline tabs', () => {
  const html = render({ schemaVersion: '4.0', engineVersion: 'test', collectedAt: 'test', mode: 'scan',
    context: {}, errors: [], inventory: [], models: [assess(model())] });
  assert.match(html, /role="tablist" aria-label="Report views"/);
  assert.match(html, /id="assessment-tab" role="tab"[^>]+aria-selected="true" aria-controls="assessment-panel"/);
  assert.match(html, /id="guide-tab" role="tab"[^>]+aria-selected="false" aria-controls="guide-panel" tabindex="-1"/);
  assert.match(html, /id="assessment-panel" role="tabpanel" aria-labelledby="assessment-tab"/);
  assert.match(html, /id="guide-panel" role="tabpanel" aria-labelledby="guide-tab" tabindex="0" hidden/);
  const guide = html.slice(html.indexOf('<section class="panel report-guide"'), html.indexOf('<footer>'));
  for (const section of ['Semantic model selector', 'Summary cards and model counts', 'Observed issues',
    'Semantic model definition and AI schema checks', 'AI readiness review', 'Model structure and supporting details',
    "What we could and couldn't review for this model", 'Additional recommendations']) assert.ok(guide.includes(`<dt>${section}</dt>`), section);
  for (const label of ['No items to assess',
    'Reviewed / needs owner validation / evidence unavailable / not reviewed'])
    assert.ok(guide.includes(`<dt>${label}</dt>`), label);
  assert.ok(guide.includes('All model review results are listed for the selected model, with detected issues first.'));
  assert.ok(!guide.includes('Questions the model should answer'));
  assert.ok(guide.includes('not a pass or fail for the whole category'));
  assert.ok(guide.includes('does not apply them'));
  assert.ok(html.includes("event.key==='ArrowRight'"));
  assert.ok(html.includes("event.key==='ArrowLeft'"));
  assert.ok(html.includes("event.key==='Home'"));
  assert.ok(html.includes("event.key==='End'"));
  assert.ok(html.includes('#assessment-panel{display:block!important}'));
});

test('report metadata preview is explicitly fictional and absent metadata is not reviewed', () => {
  const first = assess(model());
  const report = { schemaVersion: '4.0', engineVersion: 'test', collectedAt: 'test', mode: 'scan',
    context: {}, errors: [], inventory: [], models: [first] };
  const html = render(report);
  assert.match(html, /data-category="report-metadata"[\s\S]*?Not reviewed/);
  assert.match(html, /data-category="report-metadata"[\s\S]*?<span class="question-title review-title">Report context<\/span>/);
  assert.match(html, /data-category="report-metadata"><summary><span class="result-dot neutral"[^>]*><\/span><span class="question-title review-title">Report context<\/span><span class="badge neutral">Not reviewed<\/span>/);
  assert.ok(html.includes('No linked reports were reviewed.'));
  first.reportMetadata = { status: 'demo', reports: [{ name: '<report>', page: 'Sales',
    visual: 'Revenue by category', subtitle: 'Current', fields: ['Sales[Revenue]', 'Product[Category]'],
    observation: 'Confirm with owner.' }] };
  const demo = render(report);
  assert.ok(demo.includes('Fictional illustration only.'));
  assert.ok(demo.includes('&lt;report&gt;'));
  assert.ok(demo.includes('Product[Category]'));
  assert.ok(demo.includes('not a verified business definition'));
});

test('report metadata collects scoped report bindings and keeps missing evidence explicit', async () => {
  const page = { displayName: 'Sales overview' };
  const visual = { visual: { visualType: 'barChart', visualContainerObjects: {
    title: [{ properties: { text: { expr: { Literal: { Value: "'Revenue by category'" } } } } }],
    subTitle: [{ properties: { text: { expr: { Measure: {} } } } }],
  }, query: { queryState: {
    Category: { projections: [{ field: { Column: { Expression: { SourceRef: { Entity: 'Product' } }, Property: 'Category' } } }] },
    Y: { projections: [{ field: { Measure: { Expression: { SourceRef: { Entity: 'Sales' } }, Property: 'Revenue' } } }] },
  } } } };
  const parts = { 'definition/pages/p1/page.json': JSON.stringify(page),
    'definition/pages/p1/visuals/v1/visual.json': JSON.stringify(visual) };
  const parsed = extractReportMetadata(definition(parts));
  assert.equal(parsed.pages[0].visuals[0].title.value, 'Revenue by category');
  assert.equal(parsed.pages[0].visuals[0].subtitle.status, 'dynamic or unsupported');
  assert.deepEqual(parsed.pages[0].visuals[0].fields.map(f => `${f.table}[${f.name}]`), ['Product[Category]', 'Sales[Revenue]']);
  const calls = [];
  const client = api(async (url, options) => {
    calls.push([url, options.method]);
    if (url.includes('/groups/')) return response({ value: [{ id: O, name: 'Report', datasetId: M }, { id: W, name: 'Other', datasetId: W }] });
    return response(definition(parts));
  });
  const target = { id: M }, other = { id: '00000000-0000-0000-0000-000000000004' };
  const collected = await collectReportMetadata(client, [W], [target, other]);
  assert.equal(collected.get(target).reports.length, 1);
  assert.equal(collected.get(other).reports.length, 0);
  assert.equal(collected.get(target).reports[0].pages[0].visuals[0].ref, 'R2');
  assert.equal(calls.filter(([url]) => url.includes('/reports/') && url.includes('getDefinition')).length, 1);
  assert.ok(calls.every(([url]) => !url.includes('/admin/')));
  const unavailable = await collectReportMetadata(api(async () => response({}, 403)), [W], [target]);
  assert.equal(unavailable.get(target).status, 'partial');
  assert.match(unavailable.get(target).limitations[0], /HTTP 403/);
  const definitionDenied = api(async url => url.includes('/groups/')
    ? response({ value: [{ id: O, datasetId: M }, { id: W }] }) : response({}, 403));
  const partial = (await collectReportMetadata(definitionDenied, [W], [target])).get(target);
  assert.equal(partial.status, 'partial');
  assert.match(partial.reports[0].detail, /HTTP 403/);
  assert.match(partial.limitations[0], /no returned model ID/);
  const malformed = structuredClone(visual);
  malformed.visual.query.queryState.Y.projections.push({ field: { unsupported: {} } });
  assert.equal(extractReportMetadata(definition({ ...parts,
    'definition/pages/p1/visuals/v1/visual.json': JSON.stringify(malformed) })).pages[0].visuals[0].unsupportedBindings, 1);
  assert.throws(() => extractReportMetadata(definition({ 'report.json': '{}' })), /unsupported/);
  assert.throws(() => extractReportMetadata(definition({ '../definition/pages/p1/page.json': '{}' })), /unsafe/);
});

test('report preview review requires scoped report evidence and keeps it linked to the model', async t => {
  const output = path.join(await temp(t), 'preview');
  const run = spawnSync(process.execPath, [path.join(here, 'render-synthetic.mjs'), '--scenario', 'portfolio',
    '--report-preview', '--out', output], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const capture = JSON.parse(await readFile(path.join(output, 'capture.json'), 'utf8'));
  const draft = JSON.parse(await readFile(path.join(output, 'review.json'), 'utf8'));
  draft.models[0].reportReview.recommendations[0].evidenceRefs.push('E1');
  const reviewed = attachReview(capture, draft);
  const html = render(reviewed);
  assert.match(html, /data-category="report-metadata"><summary><span class="result-dot amber"[^>]*><\/span><span class="question-title review-title">Report context<\/span><span class="badge amber">1 recommendation<\/span>/);
  assert.ok(html.includes('Revenue breakdown by category'));
  assert.ok(html.includes('id="report-0-R2"'));
  assert.ok(html.includes('href="#report-0-R2"'));
  assert.ok(html.includes('href="#report-0-E1"'));
  assert.ok(html.includes('id="report-0-E1"'));
  assert.equal(reviewed.models[1].reportMetadata, undefined);
  const noRecommendations = structuredClone(reviewed);
  noRecommendations.models[0].contextualReview.reportReview.recommendations = [];
  assert.match(render(noRecommendations), /data-category="report-metadata"><summary><span class="result-dot neutral"[^>]*><\/span><span class="question-title review-title">Report context<\/span><span class="badge neutral">0 recommendations<\/span>/);
  draft.models[0].reportReview.recommendations[0].evidenceRefs = ['R999'];
  assert.throws(() => attachReview(capture, draft), /captured report evidence/);
  delete draft.models[0].reportReview;
  assert.throws(() => attachReview(capture, draft), /explicitly cover collected report metadata/);
});

test('scan opts into approved non-admin report workspace collection', async t => {
  const output = path.join(await temp(t), 'scan');
  const calls = [];
  const client = api(async (url, options) => {
    calls.push(url);
    if (url.endsWith(`/v1/workspaces/${W}`)) return response({ id: W, displayName: 'Sales workspace' });
    if (url.includes('/semanticModels?') || url.endsWith('/semanticModels'))
      return response({ value: [{ id: M, displayName: 'Sales' }] });
    if (url.includes('/semanticModels/')) return response(definition(parts()));
    if (url.includes('/groups/')) return response({ value: [{ id: O, name: 'Report', datasetId: M }] });
    if (url.includes('/reports/')) return response(definition({
      'definition/pages/p/page.json': JSON.stringify({ displayName: 'Overview' }),
      'definition/pages/p/visuals/v/visual.json': JSON.stringify({ visual: { visualType: 'card' } }),
    }));
    throw new Error(`Unexpected request ${url}`);
  });
  assert.equal(await main(['scan', '--tenant', W, '--workspace', W, '--report-workspace', O, '--out', output], { client }), 0);
  const result = JSON.parse(await readFile(path.join(output, 'assessment.json'), 'utf8'));
  assert.deepEqual(result.scope.reportWorkspaceIds, [O]);
  assert.equal(result.models[0].reportMetadata.reports[0].name, 'Report');
  assert.ok(calls.some(url => url.includes(`/groups/${O}/reports`)));
  assert.ok(calls.every(url => !url.includes('/admin/')));
});

test('model maps preserve relationships, unknown settings and disconnected tables without adding findings', () => {
  const m = {
    findings: [],
    reviewEvidence: [
      { ref: 'E1', kind: 'table', name: 'Orders', metadata: {} },
      { ref: 'E2', kind: 'table', name: 'Date', metadata: {} },
      { ref: 'E3', kind: 'table', name: '<script>offline</script>', metadata: {} },
      { ref: 'E8', kind: 'column', name: 'Orders[Amount]', metadata: {} },
      { ref: 'E9', kind: 'measure', name: 'Orders[Revenue]', metadata: {} },
      { ref: 'E4', kind: 'relationship', name: 'Opened', metadata: {
        fromTable: 'Orders', fromColumn: 'Opened', toTable: 'Date', toColumn: 'Key',
        fromCardinality: 'many', toCardinality: 'one', crossFilteringBehavior: 'oneDirection', isActive: true } },
      { ref: 'E5', kind: 'relationship', name: 'Closed', metadata: {
        fromTable: 'Orders', fromColumn: 'Closed', toTable: 'Date', toColumn: 'Key',
        fromCardinality: 'many', toCardinality: 'one', crossFilteringBehavior: 'bothDirections', isActive: false } },
      { ref: 'E6', kind: 'relationship', name: 'Unknown', metadata: {
        fromTable: 'Orders', fromColumn: 'Unknown', toTable: 'Date', toColumn: 'Key' } },
      { ref: 'E7', kind: 'relationship', name: 'Missing endpoint', metadata: {
        fromTable: 'Missing', toTable: 'Date' } },
    ],
  };
  const before = JSON.stringify(m);
  const html = renderModelMap(m, 3);
  assert.equal(JSON.stringify(m), before);
  assert.equal((html.match(/<g class="map-table(?: |")/g) ?? []).length, 3);
  assert.equal((html.match(/class="map-edge"/g) ?? []).length, 3);
  assert.match(html, /aria-label="Table: Orders"[\s\S]*?1 column · 1 measure/);
  assert.match(html, /aria-label="Table: Orders"[\s\S]*?Opened[\s\S]*?Closed/);
  assert.match(html, /data-field-kind="column"[^>]*><title>Opened \(relationship column; Type not returned · visibility not returned\)<\/title>/);
  assert.match(html, /data-field-kind="measure"[^>]*><title>Revenue \(measure\)<\/title>/);
  assert.equal((html.match(/data-field-kind="measure"/g) ?? []).length, 1);
  assert.ok(html.includes('Cards show relationship columns and up to three measures.'));
  assert.ok(html.includes('map-column-icon'));
  assert.ok(html.includes('map-measure-icon'));
  assert.equal((html.match(/marker-end=/g) ?? []).length, 2);
  assert.equal((html.match(/marker-start=/g) ?? []).length, 1);
  assert.ok(html.includes('stroke-dasharray="7 5"'));
  assert.ok(html.includes('Activity not returned'));
  assert.ok(html.includes('1 relationships cannot be drawn'));
  assert.ok(html.includes('&lt;script&gt;offline&lt;/script&gt;'));
  assert.ok(!html.includes('<script>offline'));
  assert.ok(html.includes('1 tables have no relationship links'));
  assert.ok(html.includes('Tables without relationship links'));
  assert.match(html, /data-from="map-3-E1" data-to="map-3-E2"/);
  const openedPath = html.match(/aria-label="Relationship: Opened"[\s\S]*?<path d="([^"]+)"/)[1];
  const closedPath = html.match(/aria-label="Relationship: Closed"[\s\S]*?<path d="([^"]+)"/)[1];
  assert.notEqual(openedPath, closedPath);
  assert.ok(html.includes('aria-controls="map-3-E4"'));
  assert.ok(html.includes('id="map-3-E4"'));
  assert.ok(renderModelMap({ reviewEvidence: [], findings: [] }, 0).includes('no table metadata was captured'));
  const isolated = renderModelMap({ reviewEvidence: [m.reviewEvidence[0]], findings: [] }, 0);
  assert.ok(isolated.includes('viewBox="0 0 '));
  assert.ok(!isolated.includes('Infinity'));
  const manyMeasures = structuredClone(m);
  for (const [index, name] of ['Cost', 'Profit', 'Margin'].entries()) {
    manyMeasures.reviewEvidence.push({ ref: `E${10 + index}`, kind: 'measure', name: `Orders[${name}]`, metadata: {} });
  }
  const expanded = renderModelMap(manyMeasures, 4);
  assert.equal((expanded.match(/data-field-kind="measure"/g) ?? []).length, 3);
  assert.ok(expanded.includes('More fields in table details'));
  assert.ok(expanded.includes('<strong>Orders[Margin]</strong>'));
});

test('model maps show column types and effective visibility on cards and in table details', () => {
  const definition = { model: {
    tables: [
      { name: 'Sales', columns: [
        { name: 'VisibleKey', dataType: 'int64' },
        { name: 'HiddenKey', dataType: 'string', isHidden: true },
        { name: 'MissingType' },
        { name: 'Other', dataType: '<unsafe>' },
      ] },
      { name: 'Lookup', isHidden: true, columns: [{ name: 'Key', dataType: 'string' }] },
    ],
    relationships: ['VisibleKey', 'HiddenKey', 'MissingType'].map(name => ({
      name, fromTable: 'Sales', fromColumn: name, toTable: 'Lookup', toColumn: 'Key',
    })),
  } };
  const evaluated = assess(normalizeModel({ 'model.bim': JSON.stringify(definition) }));
  const html = renderModelMap(evaluated, 0);
  assert.match(html, /<title>VisibleKey \(relationship column; int64 · visible\)<\/title>/);
  assert.match(html, /<title>HiddenKey \(relationship column; string · hidden\)<\/title>/);
  assert.match(html, /<title>MissingType \(relationship column; Type not returned · visible\)<\/title>/);
  assert.match(html, /<title>Key \(relationship column; string · hidden\)<\/title>/);
  assert.match(html, /class="map-key-label" x="14" y="10" clip-path="url\(#map-0-column-clip\)">VisibleKey<\/text><text class="map-column-status" x="236" y="10" text-anchor="end" clip-path="url\(#map-0-status-clip\)">int64 · visible<\/text>/);
  assert.match(html, /class="map-column-status"[^>]*>type \? · visible<\/text>/);
  assert.match(html, /<strong>Sales\[Other\]<\/strong><small>[^<]* · column · &lt;unsafe&gt; · visible<\/small>/);
  assert.doesNotMatch(html, /<unsafe>/);
  assert.ok(html.includes('Hidden means the column or its table is hidden; it does not restrict access.'));
});

test('model maps provide expandable on-card lists of every captured field', () => {
  const m = { findings: [], reviewEvidence: [
    { ref: 'T1', kind: 'table', name: 'Orders', metadata: {} },
    { ref: 'T2', kind: 'table', name: 'Empty', metadata: {} },
    ...Array.from({ length: 10 }, (_, i) => ({
      ref: `C${i}`, kind: 'column', name: `Orders[${i === 9 ? '<unsafe>' : `Column ${i}`}]`,
      metadata: { dataType: 'string', isHidden: i === 9 },
    })),
    ...Array.from({ length: 5 }, (_, i) => ({
      ref: `M${i}`, kind: 'measure', name: `Orders[Measure ${i}]`, metadata: {},
    })),
  ] };
  const html = renderModelMap(m, 2);
  assert.match(html, /aria-label="Expand fields for Orders" aria-expanded="false" aria-controls="map-2-T1-fields"/);
  assert.match(html, /id="map-2-T1-fields"[\s\S]*?aria-label="Captured fields for Orders"/);
  assert.match(html, /<span>&lt;unsafe&gt;<\/span><small>Column · string · hidden<\/small>/);
  assert.match(html, /<span>Measure 4<\/span><small>Measure<\/small>/);
  assert.match(html, /aria-label="Collapse fields for Orders"/);
  assert.doesNotMatch(html, /Expand fields for Empty|<unsafe>/);
  assert.equal((html.match(/data-field-kind="measure"/g) ?? []).length, 3);
});

test('model maps use complete saved diagram positions returned with the model definition', () => {
  const definitionModel = { model: {
    tables: [
      { name: 'Sales', lineageTag: 'sales-tag', columns: [{ name: 'Key', dataType: 'int64' }] },
      { name: 'Inventory', columns: [{ name: 'Key', dataType: 'int64' }] },
      { name: 'Date', columns: [{ name: 'Key', dataType: 'int64' }] },
      { name: 'Unlinked', columns: [] },
    ],
    relationships: ['Sales', 'Inventory'].map(fromTable => ({
      name: `${fromTable} date`, fromTable, fromColumn: 'Key', toTable: 'Date', toColumn: 'Key',
    })),
  } };
  const diagram = { defaultDiagram: '<All tables>', diagrams: [
    { name: 'Incomplete', nodes: [{ nodeIndex: 'Sales', location: { x: 0, y: 0 } }] },
    { name: '<All tables>', nodes: [
      { nodeIndex: 'old name', nodeLineageTag: 'sales-tag', location: { x: 0, y: 400 } },
      { nodeIndex: 'Inventory', location: { x: 400, y: 400 } },
      { nodeIndex: 'Date', location: { x: 200, y: 0 } },
      { nodeIndex: 'Unlinked', location: { x: 800, y: 0 } },
    ] },
  ] };
  const parts = decodeParts(definition({
    'model.bim': JSON.stringify(definitionModel), 'diagramLayout.json': JSON.stringify(diagram),
  }));
  const evaluated = assess(normalizeModel(parts));
  assert.equal(evaluated.modelMapLayout.status, 'captured');
  const html = renderModelMap(evaluated, 0);
  const position = name => {
    const [, x, y] = html.match(new RegExp(`<g class="map-table[^"]*" transform="translate\\(([\\d.]+) ([\\d.]+)\\)"[^>]*aria-label="Table: ${name}`));
    return { x: Number(x), y: Number(y) };
  };
  assert.ok(position('Date').y < position('Sales').y);
  assert.equal(position('Sales').y, position('Inventory').y);
  assert.ok(position('Sales').x < position('Date').x && position('Date').x < position('Inventory').x);
  assert.equal(position('Unlinked').y, position('Date').y);
  assert.ok(html.includes('saved model diagram “&lt;All tables&gt;”'));
  assert.ok(!html.includes('Tables without relationship links'));
});

test('live collection retains a returned saved diagram for assessment and rendering', async () => {
  const source = baseModel();
  const saved = { diagrams: [{ name: 'All tables', nodes: [{ nodeIndex: 'Sales', location: { x: 25, y: 40 } }] }] };
  const client = api(async url => {
    if (url.includes('getDefinition')) return response(definition({
      'model.bim': JSON.stringify(source), 'diagramLayout.json': JSON.stringify(saved),
    }));
    if (url.endsWith('/semanticModels')) return response({ value: [{ id: M, displayName: 'Sales' }] });
    throw new Error(`Unexpected request ${url}`);
  });
  const collection = await collectWorkspaces(client, [W]);
  assert.equal(collection.errors.length, 0);
  const evaluated = assess(collection.models[0]);
  assert.equal(evaluated.modelMapLayout.status, 'captured');
  assert.match(renderModelMap(evaluated, 0), /Table positions use the saved model diagram/);
});

test('missing, incomplete or unsafe saved diagram positions use an explained automatic layout', () => {
  const inputs = [
    undefined, '{',
    JSON.stringify({ diagrams: [{ name: 'partial', nodes: [] }] }),
    JSON.stringify({ diagrams: [{ name: 'overlapping', nodes: [
      { nodeIndex: 'Sales', location: { x: 0, y: 0 } },
      { nodeIndex: 'Date', location: { x: 0, y: 0 } },
    ] }] }),
  ];
  const base = { model: { tables: [{ name: 'Sales', columns: [] }, { name: 'Date', columns: [] }] } };
  for (const layout of inputs) {
    const parts = { 'model.bim': JSON.stringify(base) };
    if (layout !== undefined) parts['diagramLayout.json'] = layout;
    const evaluated = assess(normalizeModel(parts));
    assert.equal(evaluated.modelMapLayout.status, 'unavailable');
    assert.match(renderModelMap(evaluated, 0), /Table positions were arranged automatically/);
  }
  const close = assess(normalizeModel({
    'model.bim': JSON.stringify(base),
    'diagramLayout.json': JSON.stringify({ diagrams: [{ name: 'close', nodes: [
      { nodeIndex: 'Sales', location: { x: 0, y: 0 } },
      { nodeIndex: 'Date', location: { x: 0.00001, y: 0.00001 } },
    ] }] }),
  }));
  assert.equal(close.modelMapLayout.status, 'captured');
  assert.match(renderModelMap(close, 0), /saved diagram positions could not be displayed safely/);
});

test('model maps distribute a large star around its most-connected table without overlapping cards', () => {
  const reviewEvidence = [{ ref: 'E1', kind: 'table', name: 'Sales', metadata: {} }];
  for (let i = 0; i < 30; i++) {
    reviewEvidence.push({ ref: `T${i}`, kind: 'table', name: `Dimension ${i}`, metadata: {} });
    reviewEvidence.push({ ref: `R${i}`, kind: 'relationship', name: `Relationship ${i}`, metadata: {
      fromTable: 'Sales', fromColumn: `Key ${i}`, toTable: `Dimension ${i}`, toColumn: 'Key',
    } });
  }
  const html = renderModelMap({ reviewEvidence, findings: [] }, 0);
  const cards = [...html.matchAll(/<g class="map-table[^"]*" transform="translate\(([\d.]+) ([\d.]+)\)"[^>]*aria-label="Table: ([^"]+)"[\s\S]*?<rect class="map-card" width="260" height="(\d+)"/g)]
    .map(([, x, y, name, height]) => ({ x: Number(x), y: Number(y), name, height: Number(height) }));
  assert.equal(cards.length, 31);
  const hub = cards.find(card => card.name === 'Sales');
  assert.equal(cards.filter(card => card.x < hub.x).length, 15);
  assert.equal(cards.filter(card => card.x > hub.x).length, 15);
  assert.equal(new Set(cards.filter(card => card.x < hub.x).map(card => card.x)).size, 1);
  assert.equal(new Set(cards.filter(card => card.x > hub.x).map(card => card.x)).size, 1);
  for (const [index, a] of cards.entries()) for (const b of cards.slice(index + 1)) {
    assert.ok(a.x + 260 <= b.x || b.x + 260 <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y,
      `${a.name} overlaps ${b.name}`);
  }
  assert.equal((html.match(/class="map-edge"/g) ?? []).length, 30);
  assert.ok(Number(html.match(/viewBox="0 0 [\d.]+ ([\d.]+)"/)[1]) < 3000);
});

test('model maps position multiple connected hubs with their shared and separate neighbors', () => {
  const names = ['Sales', 'Orders', 'Sales A', 'Sales B', 'Orders A', 'Orders B', 'Shared', 'Unlinked'];
  const reviewEvidence = names.map((name, i) => ({ ref: `T${i}`, kind: 'table', name, metadata: {} }));
  const pairs = [
    ['Sales', 'Sales A'], ['Sales', 'Sales B'], ['Sales', 'Shared'],
    ['Orders', 'Orders A'], ['Orders', 'Orders B'], ['Orders', 'Shared'],
    ['Sales', 'Orders'],
  ];
  for (const [i, [from, to]] of pairs.entries()) reviewEvidence.push({
    ref: `R${i}`, kind: 'relationship', name: `${from} to ${to}`, metadata: {
      fromTable: from, fromColumn: `Key ${i}`, fromCardinality: 'many',
      toTable: to, toColumn: 'Key', toCardinality: 'one',
    },
  });
  const html = renderModelMap({ reviewEvidence, findings: [] }, 0);
  const cards = [...html.matchAll(/<g class="map-table[^"]*" transform="translate\(([\d.]+) ([\d.]+)\)"[^>]*aria-label="Table: ([^"]+)"[\s\S]*?<rect class="map-card" width="260" height="(\d+)"/g)]
    .map(([, x, y, name, height]) => ({ x: Number(x), y: Number(y), name, height: Number(height) }));
  const card = name => cards.find(item => item.name === name);
  assert.equal(cards.length, names.length);
  assert.equal(card('Sales').y, card('Orders').y);
  for (const name of ['Sales A', 'Sales B', 'Orders A', 'Orders B', 'Shared']) {
    assert.ok(card(name).y + card(name).height < card('Sales').y);
  }
  assert.ok(card('Unlinked').y > Math.max(...cards.filter(item => item.name !== 'Unlinked').map(item => item.y + item.height)));
  for (const [index, a] of cards.entries()) for (const b of cards.slice(index + 1)) {
    assert.ok(a.x + 260 <= b.x || b.x + 260 <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y,
      `${a.name} overlaps ${b.name}`);
  }
  assert.equal((html.match(/class="map-edge"/g) ?? []).length, pairs.length);
  assert.match(html, /aria-label="Relationship: Sales to Orders"[\s\S]*?<path d="[^"]+ V[^"]+ H[^"]+ V[^"]+"/);
});

test('multiple hubs can be arranged when relationship cardinalities are unavailable', () => {
  const tables = ['A', 'B', 'A1', 'A2', 'B1', 'B2', 'Shared'];
  const reviewEvidence = tables.map((name, i) => ({ ref: `T${i}`, kind: 'table', name, metadata: {} }));
  const pairs = [['A', 'A1'], ['A', 'A2'], ['A', 'Shared'], ['B', 'B1'], ['B', 'B2'], ['B', 'Shared']];
  pairs.forEach(([from, to], i) => reviewEvidence.push({
    ref: `R${i}`, kind: 'relationship', name: `${from}-${to}`,
    metadata: { fromTable: from, toTable: to },
  }));
  const html = renderModelMap({ reviewEvidence, findings: [] }, 0);
  const y = name => Number(html.match(new RegExp(`<g class="map-table[^"]*" transform="translate\\([\\d.]+ ([\\d.]+)\\)"[^>]*aria-label="Table: ${name}"`))[1]);
  assert.equal(y('A'), y('B'));
  assert.ok(y('Shared') < y('A'));
  assert.equal((html.match(/class="map-edge"/g) ?? []).length, pairs.length);
});

test('star layouts recognize two many-side tables with two dimensions each', () => {
  const tables = ['Sales', 'Orders', 'Sales dimension', 'Orders dimension', 'Shared date'];
  const reviewEvidence = tables.map((name, i) => ({ ref: `T${i}`, kind: 'table', name, metadata: {} }));
  const relationships = [
    { fromTable: 'Sales', toTable: 'Sales dimension', fromCardinality: 'many', toCardinality: 'one' },
    { fromTable: 'Sales', toTable: 'Shared date', fromCardinality: 'many', toCardinality: 'one' },
    { fromTable: 'Orders dimension', toTable: 'Orders', fromCardinality: 'one', toCardinality: 'many' },
    { fromTable: 'Shared date', toTable: 'Orders', fromCardinality: 'one', toCardinality: 'many' },
  ];
  relationships.forEach((metadata, i) => reviewEvidence.push({ ref: `R${i}`, kind: 'relationship', name: `R${i}`, metadata }));
  const html = renderModelMap({ reviewEvidence, findings: [] }, 0);
  const y = name => Number(html.match(new RegExp(`<g class="map-table[^"]*" transform="translate\\([\\d.]+ ([\\d.]+)\\)"[^>]*aria-label="Table: ${name}"`))[1]);
  assert.equal(y('Sales'), y('Orders'));
  assert.equal(y('Sales dimension'), y('Orders dimension'));
  assert.equal(y('Shared date'), y('Sales dimension'));
  assert.ok(y('Shared date') < y('Sales'));
  assert.equal((html.match(/class="map-edge"/g) ?? []).length, relationships.length);
});

test('model maps keep independent star schemas together in the same model', () => {
  const tables = ['Sales', 'Orders', 'Sales date', 'Sales product', 'Orders date', 'Orders supplier'];
  const reviewEvidence = tables.map((name, i) => ({ ref: `T${i}`, kind: 'table', name, metadata: {} }));
  const pairs = [['Sales', 'Sales date'], ['Sales', 'Sales product'], ['Orders', 'Orders date'], ['Orders', 'Orders supplier']];
  pairs.forEach(([from, to], i) => reviewEvidence.push({
    ref: `R${i}`, kind: 'relationship', name: `${from}-${to}`,
    metadata: { fromTable: from, toTable: to, fromCardinality: 'many', toCardinality: 'one' },
  }));
  const html = renderModelMap({ reviewEvidence, findings: [] }, 0);
  const y = name => Number(html.match(new RegExp(`<g class="map-table[^"]*" transform="translate\\([\\d.]+ ([\\d.]+)\\)"[^>]*aria-label="Table: ${name}"`))[1]);
  assert.ok(y('Sales date') < y('Sales') && y('Sales') < y('Orders date') && y('Orders date') < y('Orders'));
  assert.equal((html.match(/class="map-edge"/g) ?? []).length, pairs.length);
});

test('model maps keep shared stars together when a separate star is also present', () => {
  const tables = ['Sales', 'Inventory', 'Orders', 'Sales only', 'Shared date', 'Orders only', 'Inventory date', 'Inventory product'];
  const reviewEvidence = tables.map((name, i) => ({ ref: `T${i}`, kind: 'table', name, metadata: {} }));
  const pairs = [
    ['Sales', 'Sales only'], ['Sales', 'Shared date'], ['Orders', 'Orders only'], ['Orders', 'Shared date'],
    ['Inventory', 'Inventory date'], ['Inventory', 'Inventory product'],
  ];
  pairs.forEach(([from, to], i) => reviewEvidence.push({
    ref: `R${i}`, kind: 'relationship', name: `${from}-${to}`,
    metadata: { fromTable: from, toTable: to, fromCardinality: 'many', toCardinality: 'one' },
  }));
  const html = renderModelMap({ reviewEvidence, findings: [] }, 0);
  const y = name => Number(html.match(new RegExp(`<g class="map-table[^"]*" transform="translate\\([\\d.]+ ([\\d.]+)\\)"[^>]*aria-label="Table: ${name}"`))[1]);
  assert.equal(y('Sales'), y('Orders'));
  assert.equal(y('Shared date'), y('Sales only'));
  assert.ok(y('Shared date') < y('Sales') && y('Sales') < y('Inventory date') && y('Inventory date') < y('Inventory'));
});

test('model maps preserve three hubs and connect snowflaked tables', () => {
  const tables = ['A', 'B', 'C', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'Shared'];
  const reviewEvidence = tables.map((name, i) => ({ ref: `T${i}`, kind: 'table', name, metadata: {} }));
  const pairs = [['A', 'A1'], ['A', 'A2'], ['A', 'Shared'], ['B', 'B1'], ['B', 'B2'], ['B', 'Shared'],
    ['C', 'C1'], ['C', 'C2'], ['C', 'Shared']];
  pairs.forEach(([from, to], i) => reviewEvidence.push({
    ref: `R${i}`, kind: 'relationship', name: `${from}-${to}`,
    metadata: { fromTable: from, toTable: to, fromCardinality: 'many', toCardinality: 'one' },
  }));
  const html = renderModelMap({ reviewEvidence, findings: [] }, 0);
  const x = name => Number(html.match(new RegExp(`<g class="map-table[^"]*" transform="translate\\(([\\d.]+) [\\d.]+\\)"[^>]*aria-label="Table: ${name}"`))[1]);
  assert.ok(x('A') < x('B') && x('B') < x('C'));
  assert.equal((html.match(/class="map-edge"/g) ?? []).length, pairs.length);
  assert.match(html, /aria-label="Relationship: A-Shared"[\s\S]*?<path d="[^"]+ V[^"]+ H[^"]+ V[^"]+"/);

  const chain = ['O', 'X', 'Z', 'Y'].map((name, i) => ({ ref: `T${i}`, kind: 'table', name, metadata: {} }));
  [['O', 'X'], ['O', 'Z'], ['X', 'Y']].forEach(([from, to], i) => chain.push({
    ref: `R${i}`, kind: 'relationship', name: `${from}-${to}`, metadata: { fromTable: from, toTable: to },
  }));
  const chainHtml = renderModelMap({ reviewEvidence: chain, findings: [] }, 0);
  assert.match(chainHtml, /aria-label="Relationship: X-Y"[\s\S]*?<path d="M[\d.]+ [\d.]+ C/);
  assert.equal((chainHtml.match(/class="map-edge"/g) ?? []).length, 3);
});

test('automatic model layout separates snowflake levels and keeps disconnected tables on one bottom row', () => {
  const names = ['Fact', ...Array.from({ length: 16 }, (_, i) => `Dimension ${i}`),
    'Category', 'Subcategory', ...Array.from({ length: 6 }, (_, i) => `Disconnected ${i}`)];
  const reviewEvidence = names.map((name, i) => ({ ref: `T${i}`, kind: 'table', name, metadata: {} }));
  const pairs = [
    ...Array.from({ length: 16 }, (_, i) => ['Fact', `Dimension ${i}`]),
    ['Dimension 0', 'Category'], ['Dimension 0', 'Subcategory'],
  ];
  pairs.forEach(([from, to], i) => reviewEvidence.push({
    ref: `R${i}`, kind: 'relationship', name: `${from}-${to}`,
    metadata: { fromTable: from, toTable: to, fromCardinality: 'many', toCardinality: 'one' },
  }));
  const html = renderModelMap({ reviewEvidence, findings: [] }, 0);
  const cards = [...html.matchAll(/<g class="map-table[^"]*" transform="translate\(([\d.]+) ([\d.]+)\)"[^>]*aria-label="Table: ([^"]+)"[\s\S]*?<rect class="map-card" width="260" height="(\d+)"/g)]
    .map(([, x, y, name, height]) => ({ x: Number(x), y: Number(y), name, height: Number(height) }));
  const card = name => cards.find(item => item.name === name);
  assert.equal(cards.length, names.length);
  assert.equal(Math.abs(card('Dimension 0').x - card('Fact').x), 310);
  for (const name of ['Category', 'Subcategory']) {
    assert.equal(Math.abs(card(name).x - card('Fact').x), 620);
    assert.equal(Math.abs(card(name).x - card('Dimension 0').x), 310);
  }
  const disconnected = cards.filter(item => item.name.startsWith('Disconnected'));
  assert.equal(new Set(disconnected.map(item => item.y)).size, 1);
  assert.equal(new Set(disconnected.map(item => item.x)).size, 6);
  assert.ok(disconnected[0].y > Math.max(...cards.filter(item => !item.name.startsWith('Disconnected')).map(item => item.y + item.height)));
  for (const [index, a] of cards.entries()) for (const b of cards.slice(index + 1)) {
    assert.ok(a.x + 260 <= b.x || b.x + 260 <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y,
      `${a.name} overlaps ${b.name}`);
  }
  assert.equal((html.match(/class="map-edge"/g) ?? []).length, pairs.length);
  assert.ok(Number(html.match(/viewBox="0 0 ([\d.]+) /)[1]) < 2500);
});

test('automatic snowflake layout retains multiple hubs and all relationship links', () => {
  const names = ['Sales', 'Orders', 'Shared', 'Sales dimension', 'Orders dimension', 'Category', 'Region'];
  const reviewEvidence = names.map((name, i) => ({ ref: `T${i}`, kind: 'table', name, metadata: {} }));
  const pairs = [
    ['Sales', 'Shared'], ['Sales', 'Sales dimension'], ['Orders', 'Shared'],
    ['Orders', 'Orders dimension'], ['Sales dimension', 'Category'], ['Orders dimension', 'Region'],
  ];
  pairs.forEach(([from, to], i) => reviewEvidence.push({
    ref: `R${i}`, kind: 'relationship', name: `${from}-${to}`,
    metadata: { fromTable: from, toTable: to, fromCardinality: 'many', toCardinality: 'one' },
  }));
  const html = renderModelMap({ reviewEvidence, findings: [] }, 0);
  const y = name => Number(html.match(new RegExp(`<g class="map-table[^"]*" transform="translate\\([\\d.]+ ([\\d.]+)\\)"[^>]*aria-label="Table: ${name}"`))[1]);
  assert.equal(y('Sales'), y('Orders'));
  assert.ok(y('Category') < y('Sales dimension') && y('Sales dimension') < y('Sales'));
  assert.ok(y('Region') < y('Orders dimension') && y('Orders dimension') < y('Orders'));
  assert.equal((html.match(/class="map-edge"/g) ?? []).length, pairs.length);
});

test('model maps link directly named checks and cited recommendations without marking unrelated objects', () => {
  const model = {
    findings: [
      { result: 'issue detected', checkId: 'SM-AI-307', title: 'Review key', recommendation: 'Review it.',
        objects: [{ name: 'Orders[Key]' }] },
      { result: 'issue detected', checkId: 'SM-AI-706', title: 'Review relationship', recommendation: 'Compare types.',
        objects: [{ name: 'Order Date: Orders[Key] (int64) -> Date[Key] (string)' }] },
      { result: 'no issue detected', checkId: 'SM-AI-999', objects: [{ name: 'Other' }] },
    ],
    reviewEvidence: [
      { ref: 'E1', kind: 'table', name: 'Orders', metadata: {} },
      { ref: 'E2', kind: 'table', name: 'Date', metadata: {} },
      { ref: 'E3', kind: 'table', name: 'Other', metadata: {} },
      { ref: 'E4', kind: 'column', name: 'Orders[Key]', metadata: {} },
      { ref: 'E5', kind: 'relationship', name: 'Order Date', metadata: {
        fromTable: 'Orders', fromColumn: 'Key', toTable: 'Date', toColumn: 'Key', isActive: false } },
      { ref: 'E6', kind: 'relationship', name: 'Another path', metadata: {
        fromTable: 'Orders', fromColumn: 'Key', toTable: 'Date', toColumn: 'Key', isActive: true } },
    ],
    contextualReview: { areas: [{ recommendations: [
      { title: 'Explain key', reason: 'Confirm meaning.', evidenceRefs: ['E4', 'context'] },
      { title: 'Review date path', reason: 'Confirm date role.', evidenceRefs: ['E5'] },
      { title: 'General context', reason: 'Confirm context.', evidenceRefs: ['context'] },
    ] }] },
  };
  const html = renderModelMap(model, 2);
  assert.match(html, /aria-label="Table: Orders; linked review items"/);
  assert.match(html, /class="map-review-icon"[^>]*aria-hidden="true"/);
  assert.match(html, /aria-label="Table: Date"/);
  assert.doesNotMatch(html, /aria-label="Table: (?:Date|Other); linked review items"/);
  assert.match(html, /class="map-edge map-has-review"[^>]*aria-label="Relationship: Order Date; linked review items"/);
  assert.match(html, /class="map-edge"[^>]*aria-label="Relationship: Another path"/);
  assert.match(html, /href="#finding-2-SM-AI-307"/);
  assert.match(html, /href="#finding-2-SM-AI-706"/);
  assert.match(html, /href="#recommendation-2-0-0"/);
  assert.match(html, /href="#recommendation-2-0-1"/);
  assert.doesNotMatch(html, /href="#recommendation-2-0-2"/);
  assert.match(html, /An unmarked item is not a pass/);
});

test('empty and failed dashboards never imply successful assessment or approval', () => {
  const base = { schemaVersion: '3.0', engineVersion: 'test', collectedAt: 'test', mode: 'scan', context: {}, errors: [], inventory: [] };
  const empty = render({ ...base, models: [] });
  assert.ok(empty.includes('No checks executed.'));
  assert.ok(empty.includes('No models assessed.'));
  const failed = render({ ...base, models: [{ name: 'Denied', captureStatus: 'FAILED', findings: [], error: 'Access denied <403>' }] });
  assert.ok(failed.includes('Collection needs attention'));
  assert.ok(failed.includes('Model not assessed'));
  assert.ok(failed.includes('Access denied &lt;403&gt;'));
  assert.ok(!failed.includes('Customer approval pending</span>'));
});

test('output files never overwrite a previous customer run', async t => {
  const dir = await temp(t), output = path.join(dir, 'report');
  await writeOutputs(output, { 'index.html': 'Original' });
  await assert.rejects(() => writeOutputs(output, { 'index.html': 'Replacement' }), /EEXIST/);
  assert.equal(await readFile(path.join(output, 'index.html'), 'utf8'), 'Original');
});

test('scan command runs through mocked REST collection to standalone HTML and JSON', async t => {
  const dir = await temp(t), output = path.join(dir, 'report');
  const payload = definition(await fixtureParts());
  const client = api(async url => url.endsWith(`/v1/workspaces/${W}`)
    ? response({ id: W, displayName: 'Finance & Sales' }) : url.includes('getDefinition')
      ? response(payload) : response({ value: [{ id: M, displayName: 'Contoso' }] }));
  const args = ['scan', '--tenant', W, '--workspace', W, '--out', output, '--domain', 'Synthetic sales'];
  assert.equal(await main(args, { client }), 0);
  const html = await readFile(path.join(output, 'index.html'), 'utf8');
  assert.ok(html.startsWith('<!doctype html>'));
  assert.match(html, /Preliminary scan: assistant review not completed/);
  assert.ok(html.includes(`Finance &amp; Sales (${W})`));
  assert.ok(html.includes(`Contoso &mdash; Finance &amp; Sales (${W})`));
  const report = JSON.parse(await readFile(path.join(output, 'assessment.json'), 'utf8'));
  assert.equal(report.schemaVersion, '4.0');
  assert.equal(report.engineVersion, '0.6.0');
  assert.equal(report.reviewContractVersion, REVIEW_CONTRACT_VERSION);
  assert.equal(report.mode, 'scan');
  assert.deepEqual(report.scope.workspaceIds, [W]);
  assert.deepEqual(report.workspaces, [{ id: W, name: 'Finance & Sales' }]);
  assert.equal(report.inventory.length, 1);
  assert.equal(report.context.domain, 'Synthetic sales');
  assert.deepEqual(report.context.questions, []);
  assert.equal(report.models[0].findings.length, RULES.length);
  assert.equal(report.models[0].gapStatus, 'Issues detected');
  assert.equal(report.models[0].configurationEvidence.length, 4);
  assert.equal(report.models[0].notAssessed.length, 3);
  assert.equal(report.models[0].optionalDiagnostics.length, 5);
  assert.ok(report.models[0].customerValidation.some(v => v.mandatory));
  await assert.rejects(() => main(args, { client }), /already exists/);
});

test('live scan accepts multiline descriptions and reports model failures in errors', async t => {
  const output = path.join(await temp(t), 'report');
  const valid = baseModel();
  valid.model.tables[0].description = ['Synthetic table', 'Second line'];
  const invalid = baseModel();
  invalid.model.tables[0].description = ['Synthetic description', 2];
  const client = api(async url => {
    if (url.endsWith(`/v1/workspaces/${W}`)) return response({ id: W, displayName: 'Synthetic workspace' });
    if (url.includes('getDefinition')) return response(definition({ 'model.bim': JSON.stringify(url.includes(M) ? valid : invalid) }));
    return response({ value: [{ id: M, displayName: 'Good' }, { id: O, displayName: 'Invalid' }] });
  });
  assert.equal(await main(['scan', '--tenant', W, '--workspace', W, '--out', output], { client }), 2);
  const report = JSON.parse(await readFile(path.join(output, 'assessment.json'), 'utf8'));
  assert.equal(report.models[0].captureStatus, 'SUCCESS');
  assert.equal(report.models[0].reviewEvidence.find(item => item.kind === 'table').metadata.description, 'Synthetic table\nSecond line');
  assert.equal(report.models[1].captureStatus, 'FAILED');
  assert.ok(report.errors.some(error => error.modelId === O && /descriptions must/.test(error.detail)));
  assert.match(await readFile(path.join(output, 'index.html'), 'utf8'), /Model capture failed: Model descriptions must/);
});

test('scan keeps a successful model and visibly reports a workspace name lookup failure', async t => {
  const output = path.join(await temp(t), 'report');
  const client = api(async url => url.endsWith(`/v1/workspaces/${W}`) ? response({}, 403)
    : url.includes('getDefinition') ? response(definition(parts()))
      : response({ value: [{ id: M, displayName: 'Sales' }] }));
  assert.equal(await main(['scan', '--tenant', W, '--workspace', W, '--out', output], { client }), 0);
  const report = JSON.parse(await readFile(path.join(output, 'assessment.json'), 'utf8'));
  assert.equal(report.models[0].captureStatus, 'SUCCESS');
  assert.match(report.workspaces[0].nameError, /HTTP 403/);
  const html = await readFile(path.join(output, 'index.html'), 'utf8');
  assert.ok(html.includes(`<option value="0">${W}</option>`));
  assert.ok(html.includes(`Workspace name unavailable for ${W}; showing the workspace ID instead.`));
  assert.match(html, /HTTP 403 during metadata collection/);
});

test('scan retains partial and failed captures with a nonzero exit', async t => {
  const dir = await temp(t);
  for (const [label, payload, expected] of [
    ['partial', definition({ ...parts(), 'Copilot/schema.json': '{invalid}' }), 'PARTIAL'],
    ['failed', definition({ 'definition/model.tmdl': 'model Model' }), 'FAILED'],
  ]) {
    const output = path.join(dir, label);
    const client = api(async url => url.endsWith(`/v1/workspaces/${W}`)
      ? response({ id: W, displayName: 'Sales workspace' }) : url.includes('getDefinition')
        ? response(payload) : response({ value: [{ id: M, displayName: 'Sales' }] }));
    assert.equal(await main(['scan', '--tenant', W, '--workspace', W, '--out', output], { client }), 2);
    const report = JSON.parse(await readFile(path.join(output, 'assessment.json'), 'utf8'));
    assert.equal(report.models[0].captureStatus, expected);
    assert.ok((await readFile(path.join(output, 'index.html'), 'utf8')).startsWith('<!doctype html>'));
    if (expected === 'FAILED') {
      assert.deepEqual(report.models[0].findings, []);
      assert.ok(report.errors.some(error => error.modelId === M && /Expected model\.bim/.test(error.detail)));
    }
  }
});

test('discover command still writes inventory without retrieving model definitions', async t => {
  const dir = await temp(t), output = path.join(dir, 'inventory');
  const calls = [];
  const client = api(async url => {
    calls.push(url);
    if (url.endsWith('getInfo')) return response({ id: O }, 202);
    if (url.includes('scanStatus')) return response({ status: 'Succeeded' });
    return response({ workspaces: [{ id: W, datasets: [{ id: M, name: 'Sales' }] }] });
  });
  assert.equal(await main(['discover', '--tenant', W, '--workspace', W, '--out', output], { client }), 0);
  const data = JSON.parse(await readFile(path.join(output, 'discovery.json'), 'utf8'));
  assert.equal(data.kind, 'discovery');
  assert.equal(data.tenantId, W);
  assert.equal(data.models[0].id, M);
  assert.ok(!calls.some(url => url.includes('getDefinition')));
  await assert.rejects(() => access(path.join(output, 'assessment.json')));
});

test('CLI is live-only and refuses exports and implicit tenant scans without writing output', async t => {
  const dir = await temp(t);
  const output = path.join(dir, 'export');
  for (const args of [
    ['offline', '--out', output],
    ['offline', '--input', fixture, '--out', output],
    ['scan', '--tenant', W, '--workspace', W, '--input', fixture, '--out', output],
  ]) {
    const run = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Choose scan or discover|Unknown option/);
    await assert.rejects(() => access(output));
  }
  const help = spawnSync(process.execPath, [cli, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.ok(!/offline|--input|TMDL|--questions|--inventory/.test(help.stdout));
  assert.match(help.stdout, /Collection uses APIs only/);
  assert.match(help.stdout, /scan/);
  assert.match(help.stdout, /discover/);
  const live = spawnSync(process.execPath, [cli, 'scan', '--tenant', W, '--out', path.join(dir, 'live')], { encoding: 'utf8' });
  assert.equal(live.status, 1);
  await assert.rejects(() => access(path.join(dir, 'live')));
});

test('broader structural checks report exact evidence without claiming model suitability', () => {
  const m = model();
  m.model.tables.push({ name: 'Parameters', description: 'Parameters', columns: [{ name: 'Choice' }],
    hierarchies: [{ name: 'Broken', levels: [{ name: 'Missing', column: 'Absent' }] }] });
  m.model.tables[0].measures.push({ name: 'Alias', expression: '1' });
  const assessed = assess(m);
  for (const id of ['701', '702', '703', '704', '705']) assert.equal(result(assessed, id).result, 'issue detected', id);
  assert.deepEqual(result(assessed, '701').objects.map(o => o.name), ['Sales', 'Parameters']);
  assert.deepEqual(result(assessed, '703').objects.map(o => o.name), ['Parameters[Choice]']);
  assert.match(result(assessed, '705').evidence, /not semantic equivalence/);
  m.model.tables[1].columns[0].type = 'calculated';
  assert.equal(result(assess(m), '703').result, 'no issue detected');
  m.model.tables[1].hierarchies[0].levels[0].column = 'Choice';
  assert.equal(result(assess(m), '702').result, 'no issue detected');
  for (const finding of assessed.findings) assert.match(finding.source, /^https:\/\/learn\.microsoft\.com\//);
});

test('disconnected calculation groups do not create relationship findings', () => {
  const m = model();
  m.model.tables.push({ name: 'Date', columns: [{ name: 'DateKey' }] });
  m.model.relationships = [{ name: 'Sales Date', fromTable: 'Sales', toTable: 'Date' }];
  m.model.tables.push({ name: 'Time intelligence', calculationGroup: { calculationItems: [] }, columns: [] });
  let finding = result(assess(m), '701');
  assert.equal(finding.result, 'no issue detected');
  assert.deepEqual(finding.objects, []);
  assert.match(finding.evidence, /Calculation groups are excluded/);
  m.model.tables.push({ name: 'Targets', columns: [] });
  finding = result(assess(m), '701');
  assert.equal(finding.result, 'issue detected');
  assert.deepEqual(finding.objects.map(item => item.name), ['Targets']);
  m.model.tables = [m.model.tables[0], m.model.tables[2]];
  m.model.relationships = [];
  assert.equal(result(assess(m), '701').result, 'not applicable');
});

test('disconnected map cards distinguish calculation groups and possible measures tables', () => {
  const m = model();
  m.model.tables.push(
    { name: 'Time intelligence', calculationGroup: { calculationItems: [] }, columns: [] },
    { name: 'Metrics', columns: [{ name: 'Placeholder', isHidden: true }], measures: [{ name: 'Total', expression: '1' }] },
    { name: 'Targets', columns: [{ name: 'Target' }] },
    { name: 'Mixed', columns: [{ name: 'Value' }], measures: [{ name: 'Total', expression: '1' }] },
    { name: 'Hidden data', isHidden: true, columns: [{ name: 'Value' }], measures: [{ name: 'Total', expression: '1' }] },
  );
  const assessed = assess(m);
  assert.ok(!result(assessed, '701').objects.some(item => item.name === 'Time intelligence'));
  const html = renderModelMap(assessed, 0);
  const card = name => html.match(new RegExp(`<g class="map-table[^"]*"[^>]*aria-label="Table: ${name}[^"]*"[^>]*>[\\s\\S]*?<\\/g>(?=\\s*<g class="map-table|<\\/svg>)`))?.[0];
  assert.match(card('Time intelligence'), /aria-description="Calculation group"/);
  assert.match(card('Metrics'), /aria-description="Possible measures table"/);
  assert.match(card('Targets'), /aria-description="Table"/);
  assert.match(card('Mixed'), /aria-description="Table"/);
  assert.match(card('Hidden data'), /aria-description="Table"/);
  const groupRef = assessed.reviewEvidence.find(item => item.kind === 'table' && item.name === 'Time intelligence').ref;
  const groupDetails = html.match(new RegExp(`<section id="map-0-${groupRef}"[^>]*>[\\s\\S]*?<\\/section>`))[0];
  assert.match(groupDetails, /finding-0-SM-AI-308/);
  assert.doesNotMatch(groupDetails, /finding-0-SM-AI-701/);
  assert.ok(html.includes('excluded from the disconnected-table check'));
  assert.ok(html.includes('A review badge on a calculation group can refer to another check or recommendation.'));
  assert.match(renderModelMap({ reviewEvidence: [{ ref: 'E1', kind: 'table', name: 'Legacy', metadata: {} }], findings: [] }, 0),
    /aria-description="Table \(type not captured\)"/);
});

test('identifier summarization guidance does not imply IDs must be summed', () => {
  const m = model();
  m.model.tables[0].columns = [
    { name: 'CustomerKey', dataType: 'int64', summarizeBy: 'sum' },
    { name: 'ProductKey', dataType: 'int64', summarizeBy: 'none' },
    { name: 'OrderKey', dataType: 'int64', summarizeBy: 'count' },
  ];
  const finding = result(assess(m), '307');
  assert.deepEqual(finding.objects.map(item => item.name), ['Sales[CustomerKey]', 'Sales[OrderKey]']);
  assert.match(finding.title, /set to summarize/);
  assert.match(finding.recommendation, /Don't summarize/);
  assert.match(finding.recommendation, /counting may be intentional/i);
});

test('guidance covers all eight areas but never marks collection as contextual review', async () => {
  const m = normalizeModel(await fixtureParts(), { id: M, workspaceId: W, source: 'mock Fabric definition' });
  const assessed = assess(m);
  assert.equal(assessed.guidanceCoverage.length, 8);
  assert.ok(assessed.guidanceCoverage.every(a => a.status === 'not reviewed'));
  assert.equal(assessed.contextualReview, null);
  assert.ok(assessed.reviewEvidence.some(e => e.kind === 'instructions' && e.metadata.text.length));
  assert.ok(assessed.reviewEvidence.some(e => e.kind === 'ai-schema'));
  assert.ok(!JSON.stringify(assessed.reviewEvidence).includes('partitions'));
  assert.ok(assessed.guidanceCoverage.find(a => a.id === 'schema').executedChecks.includes('SM-AI-203'));
  const noSchema = assess(model());
  assert.deepEqual(noSchema.guidanceCoverage.find(a => a.id === 'schema').executedChecks, []);
});

test('malformed hierarchy and calculation collections fail even without relationships', () => {
  for (const extra of [
    { hierarchies: [{ name: 'Broken', levels: {} }] },
    { hierarchies: [{ name: 'Broken', levels: [null] }] },
    { hierarchies: [{ name: 'Broken', levels: [{ name: 'Level without column' }] }] },
    { calculationGroup: { calculationItems: 'invalid' } },
    { calculationGroup: { calculationItems: [null] } },
    { calculationGroup: true },
  ]) {
    const raw = baseModel();
    Object.assign(raw.model.tables[0], extra);
    assert.throws(() => normalizeModel({ 'model.bim': JSON.stringify(raw) }), /Invalid hierarchy|Invalid calculation/);
  }
});

test('repeated DAX heuristic preserves internal whitespace and literal meaning', () => {
  const m = model();
  m.model.tables[0].measures = [
    { name: 'With Space', expression: ' "a b" ' },
    { name: 'Without Space', expression: '"ab"' },
  ];
  assert.equal(result(assess(m), '705').result, 'no issue detected');
  m.model.tables[0].measures[1].expression = ['"a b"'];
  assert.equal(result(assess(m), '705').result, 'issue detected');
});

const reviewReport = () => ({
  schemaVersion: '4.0', engineVersion: '0.6.0', reviewContractVersion: REVIEW_CONTRACT_VERSION, rubric: RUBRIC, runId: 'test-run', mode: 'scan',
  context: {}, errors: [], inventory: [], collectedAt: 'test',
  models: [assess(normalizeModel(parts(), { id: M, workspaceId: W, source: 'mock definition' }))],
});
const draftReview = report => ({
  runId: report.runId, reviewer: 'Synthetic contextual review',
  models: report.models.filter(m => m.captureStatus !== 'FAILED').map(m => ({
    id: m.id, workspaceId: m.workspaceId,
    questionCoverage: [],
    areas: AREAS.map(a => ({ areaId: a.id, status: 'requires owner validation', detail: a.boundary, recommendations: [],
      observations: REVIEW_TOPICS[a.id].map(topicId => ({
        topicId, status: 'requires owner validation', detail: 'Owner context required; no semantic conclusion inferred.', evidenceRefs: [],
      })),
    })),
  })),
});

test('model-specific test prompts use visible metadata and stay unverified', () => {
  const first = model();
  first.model.tables[0].columns.push({ name: 'Secret', isHidden: true }, { name: 'CustomerKey', isKey: true });
  first.model.tables[0].measures.unshift({ name: 'Hidden KPI', isHidden: true });
  const result = assess(first);
  assert.deepEqual(result.suggestedTestPrompts.map(item => item.category), ['common', 'common', 'ambiguous', 'edge']);
  const text = JSON.stringify(result.suggestedTestPrompts);
  assert.match(text, /Sales\[Total\]/);
  assert.match(text, /Sales\[Amount\]/);
  assert.doesNotMatch(text, /Secret|CustomerKey|Hidden KPI/);
  assert.ok(result.suggestedTestPrompts.every(prompt =>
    prompt.evidenceRefs.every(ref => result.reviewEvidence.some(item => item.ref === ref))));
  const hidden = model();
  hidden.model.tables[0].isHidden = true;
  assert.deepEqual(assess(hidden).suggestedTestPrompts, []);
  const noMeasures = model();
  noMeasures.model.tables[0].measures = [];
  assert.match(assess(noMeasures).suggestedTestPrompts[0].text, /available values/);
});

test('contextual test prompts are evidence-linked, model-scoped, escaped and optional', () => {
  const report = reviewReport();
  report.context.businessContext = 'The owner asked about approved revenue.';
  const draft = draftReview(report);
  const ref = report.models[0].reviewEvidence.find(item => item.kind === 'measure').ref;
  draft.models[0].suggestedTestPrompts = [
    { category: 'common', text: 'Show <approved revenue>.', evidenceRefs: [ref, 'context'] },
    { category: 'ambiguous', text: 'How is revenue?', evidenceRefs: [ref] },
    { category: 'edge', text: 'What if no data matches?', evidenceRefs: [ref] },
  ];
  const reviewed = attachReview(report, draft);
  const html = render(reviewed);
  assert.match(html, /<details class="coverage business-question test-prompts"><summary><span class="result-dot neutral" aria-hidden="true"><\/span><span class="question-title review-title">Suggested test prompts<\/span><span class="badge neutral">3 suggestions<\/span>/);
  assert.match(html, /3 suggestions<\/span><span class="question-chevron review-chevron" aria-hidden="true"><img src="data:image\/png;base64,[A-Za-z0-9+/=]+" alt="" width="18" height="18"><\/span><\/summary>/);
  assert.match(html, /Show &lt;approved revenue&gt;\./);
  assert.match(html, /Common questions/);
  assert.match(html, /Ambiguous questions/);
  assert.match(html, /Edge cases/);
  assert.match(html, /These prompts have not been run or verified/);
  assert.match(html, /copilot-evaluate-data#start-with-focused-business-questions/);
  const reviewStart = html.indexOf('<div class="subsection" data-summary-target="ai-review">');
  const promptsStart = html.indexOf('<details class="coverage business-question test-prompts">');
  const followupsStart = html.indexOf('<div class="subsection" data-summary-target="followups">');
  assert.ok(reviewStart < html.indexOf('data-category="report-metadata"', reviewStart));
  assert.ok(html.indexOf('data-category="report-metadata"', reviewStart) < promptsStart);
  assert.ok(promptsStart < followupsStart);
  assert.doesNotMatch(html, /Show <approved revenue>/);
  const withoutCoverage = structuredClone(reviewed);
  withoutCoverage.models[0].guidanceCoverage = [];
  const fallbackHtml = render(withoutCoverage);
  assert.ok(fallbackHtml.includes('AI readiness review recommendations are not available in this report.'));
  assert.ok(fallbackHtml.indexOf('data-summary-target="ai-review"') < fallbackHtml.indexOf('Suggested test prompts'));
  for (const change of [
    prompts => { prompts[0].evidenceRefs = ['E999']; },
    prompts => { prompts[0].category = 'invented'; },
    prompts => { prompts[0].text = ''; },
    prompts => { prompts[0].evidenceRefs = []; },
  ]) {
    const invalid = structuredClone(draft);
    change(invalid.models[0].suggestedTestPrompts);
    assert.throws(() => attachReview(report, invalid), /Suggested test prompt|suggested test prompt/);
  }
  const missingContext = structuredClone(report);
  missingContext.context = {};
  assert.throws(() => attachReview(missingContext, draft), /unavailable business context/);
  const secondModel = structuredClone(report.models[0]);
  secondModel.id = O;
  report.models.push(secondModel);
  draft.models.push(draftReview(report).models[1]);
  const isolated = attachReview(report, draft);
  assert.equal(isolated.models[0].contextualReview.suggestedTestPrompts[0].text, 'Show <approved revenue>.');
  assert.equal(isolated.models[1].contextualReview.suggestedTestPrompts, undefined);
  report.models.pop();
  draft.models.pop();
  delete draft.models[0].suggestedTestPrompts;
  assert.ok(render(attachReview(report, draft)).includes('Starting-point templates based on visible model metadata.'));
  draft.models[0].suggestedTestPrompts = [];
  assert.ok(render(attachReview(report, draft)).includes('No prompts were suggested from the available evidence.'));
});

test('report explains live and demo sources plainly without repeating object provenance', () => {
  for (const [source, label] of [
    ['Fabric getDefinition (TMSL)', 'Read from your semantic model in Fabric.'],
    ['Bundled synthetic fixture; no tenant connection or scan', 'Sample model for demonstration only. No Fabric tenant was accessed.'],
    ['Unknown <source>', 'Unknown &lt;source&gt;'],
  ]) {
    const report = reviewReport();
    const model = report.models[0];
    model.source = source;
    for (const finding of model.findings) {
      finding.evidenceSource = source;
      finding.objects = [{ name: 'Sales[Amount]', source }];
    }
    const html = render(report);
    assert.ok(html.includes(`Where this was checked: ${label}`));
    assert.ok(!html.includes(`<code>Sales[Amount]</code><small>${label}</small>`));
    assert.equal(model.findings[0].evidenceSource, source);
  }
});

test('model summary distinguishes capture completion from customer approval', () => {
  const report = reviewReport();
  const html = render(report);
  assert.ok(html.includes('Capture complete'));
  assert.ok(html.includes('aria-label="Model summary"'));
  assert.ok(html.includes('<strong>7</strong><span>General follow-ups</span>'));
  assert.ok(!html.includes('Customer approval'));
  assert.ok(!html.includes('Required customer validation'));
  const finding = report.models[0].findings[0];
  assert.ok(html.indexOf(`<strong>${finding.title}</strong>`) < html.indexOf(`class="check-code">${finding.checkId}`));
  report.models[0].captureStatus = 'PARTIAL';
  assert.ok(render(report).includes('Capture incomplete'));
  report.models[0] = { captureStatus: 'FAILED', findings: [], name: 'Denied', error: '403' };
  assert.ok(render(report).includes('Capture failed'));
});

test('AI prerequisite follow-up is customer-facing for new and older captures', () => {
  const report = reviewReport();
  const item = report.models[0].customerValidation.find(v => v.title === 'Current tenant, capacity and runtime prerequisites');
  const wording = 'Before using this model with your intended AI experience, confirm that your licenses, Fabric capacity and tenant settings meet its requirements. Requirements vary by experience.';
  assert.equal(item.detail, wording);
  assert.ok(render(report).includes('Check your AI prerequisites'));
  item.detail = 'Verify current supported licensing, tenant settings, capacity and indexing prerequisites in the customer environment.';
  assert.ok(render(report).includes(wording));
  assert.equal(item.detail, 'Verify current supported licensing, tenant settings, capacity and indexing prerequisites in the customer environment.');
  item.detail = 'A model-specific prerequisite remains to be confirmed.';
  assert.ok(render(report).includes(item.detail));
});

test('finding details distinguish detected issues from clear and inapplicable checks', () => {
  const raw = baseModel();
  raw.model.tables[0].columns[0].description = 'x'.repeat(200);
  raw.model.tables[0].columns.push({ name: 'Hidden', isHidden: true, description: 'x'.repeat(201) });
  const assessed = () => assess(normalizeModel({ 'model.bim': JSON.stringify(raw) }, { name: 'Sales', source: 'synthetic definition' }));
  const report = reviewReport();
  report.models[0] = assessed();
  assert.equal(result(report.models[0], '206').result, 'no issue detected');
  assert.match(result(report.models[0], '206').evidence, /^No visible descriptions exceed 200 characters\./);
  // Saved captures can retain the older evidence wording.
  result(report.models[0], '206').evidence = 'Visible descriptions over 200 characters (review the opening context): 0.';
  let html = render(report);
  const card = (markup, id) => markup.split(`id="finding-0-SM-AI-${id}"`)[1].split('</details>')[0];
  assert.match(card(html, '206'), /No visible descriptions exceed 200 characters/);
  assert.doesNotMatch(card(html, '206'), /Recommended action|priority/);
  assert.match(card(html, '206'), /Microsoft Learn/);
  assert.match(card(html, '308'), /No items to assess/);
  assert.match(card(html, '308'), /0 calculation groups/);
  assert.equal(result(report.models[0], '308').result, 'not applicable');
  assert.doesNotMatch(card(html, '308'), /Recommended action|priority/);
  assert.match(card(html, '301'), /No issue detected for this check/);
  assert.doesNotMatch(card(html, '301'), /Recommended action|priority/);

  raw.model.tables[0].columns[0].description = 'x'.repeat(201);
  report.models[0] = assessed();
  assert.match(result(report.models[0], '206').evidence, /^1 visible description exceeds 200 characters\./);
  html = render(report);
  assert.match(card(html, '206'), /Recommended action/);
  assert.match(card(html, '206'), /Medium priority/);
});

test('detected findings explain the risk and retain escaped technical evidence without changing the assessment', () => {
  const report = reviewReport();
  const finding = result(report.models[0], '106');
  Object.assign(finding, {
    result: 'issue detected',
    evidence: '1 flagged field: <ID & key>. Suitability is unverified.',
    evidenceSource: 'Captured <definition>',
    objects: [{ name: 'Sales[<ID & key>]', source: 'Captured <definition>' }],
  });
  const before = structuredClone(report);
  const html = render(report);
  const card = html.split('id="finding-0-SM-AI-106"')[1].split('</details>')[0];
  assert.match(card, /<h4>What we found<\/h4>/);
  assert.match(card, /<h4>Why it matters<\/h4>/);
  assert.match(card, /<h4>Recommended action<\/h4>/);
  assert.match(card, /Sales\[&lt;ID &amp; key&gt;\]/);
  assert.match(card, /<summary>Technical evidence<\/summary>/);
  assert.match(card, /1 flagged field: &lt;ID &amp; key&gt;\. Suitability is unverified\./);
  assert.match(card, /Captured &lt;definition&gt;/);
  assert.deepEqual(report, before);

  finding.checkId = 'SM-AI-unknown';
  const legacyCard = render(report).split('id="finding-0-SM-AI-unknown"')[1].split('</details>')[0];
  assert.match(legacyCard, /<h4>What we observed<\/h4>/);
  assert.match(legacyCard, /1 flagged field: &lt;ID &amp; key&gt;/);
  assert.doesNotMatch(legacyCard, /<h4>Why it matters<\/h4>/);
});

test('attached recommendations are escaped, evidence-referenced, linked and separate from findings', () => {
  const report = reviewReport(), draft = draftReview(report);
  const area = draft.models[0].areas.find(a => a.areaId === 'descriptions');
  area.status = 'reviewed with recommendations';
  area.observations[0] = { topicId: area.observations[0].topicId, status: 'reviewed', detail: 'Captured description was reviewed; business meaning remains unverified.', evidenceRefs: ['E1'] };
  area.recommendations.push({ title: '<script>not executable</script>', category: 'ai-readiness', evidenceRefs: ['E1'],
    reason: 'Table purpose needs owner confirmation.', impact: 'Unclear grain can cause <incorrect> interpretations.', recommendation: 'Describe the grain.',
    documentationUrl: AREAS.find(a => a.id === 'descriptions').documentationUrl });
  const merged = attachReview(report, draft);
  assert.deepEqual(merged.models[0].findings, report.models[0].findings);
  assert.deepEqual(merged.models[0].customerValidation, report.models[0].customerValidation);
  assert.equal(report.models[0].contextualReview, null);
  assert.ok(report.models[0].guidanceCoverage.every(a => a.status === 'not reviewed'));
  assert.equal(merged.models[0].guidanceCoverage.find(a => a.id === 'descriptions').status, 'reviewed with recommendations');
  assert.ok(merged.models[0].customerValidation.every(v => v.documentationUrl.startsWith('https://learn.microsoft.com/')));
  const html = render(merged);
  const areaIndex = merged.models[0].contextualReview.areas.findIndex(a => a.areaId === 'descriptions');
  assert.ok(html.includes(`id="recommendation-0-${areaIndex}-0"`));
  assert.ok(html.includes(`href="#recommendation-0-${areaIndex}-0"`));
  assert.ok(html.includes('AI readiness review'));
  assert.ok(!html.includes('Microsoft reference rubric'));
  assert.ok(!html.includes('Reviewer:'));
  assert.ok(!html.includes('Business context (user-provided, not verified):'));
  assert.equal(merged.rubric.revision, RUBRIC.revision);
  assert.ok(html.includes('Official documentation'));
  assert.ok(html.includes('&lt;script&gt;not executable&lt;/script&gt;'));
  assert.ok(html.includes('<strong>What we found:</strong> Table purpose needs owner confirmation.'));
  assert.ok(html.includes('<strong>Why it matters:</strong> Unclear grain can cause &lt;incorrect&gt; interpretations.'));
  assert.ok(html.includes('<strong>Suggested action:</strong> Describe the grain.'));
  assert.match(html, /<details class="coverage recommendation-evidence"><summary>Supporting evidence<\/summary>/);
  assert.ok(!html.includes('<script>not executable</script>'));
  assert.equal((html.match(/<details class="finding"[^>]+data-result=/g) ?? []).length, 15);
});

test('recommendation evidence links target the corresponding model details', () => {
  const report = reviewReport(), draft = draftReview(report);
  const area = draft.models[0].areas.find(a => a.areaId === 'descriptions');
  area.status = 'reviewed with recommendations';
  area.observations[0] = { topicId: area.observations[0].topicId, status: 'reviewed', detail: 'Description reviewed.', evidenceRefs: ['E1'] };
  area.recommendations.push({ title: 'Review evidence', category: 'ai-readiness', evidenceRefs: ['E1', 'context'],
    reason: 'Confirm meaning.', recommendation: 'Discuss with the owner.',
    documentationUrl: AREAS.find(a => a.id === 'descriptions').documentationUrl });
  const merged = attachReview(report, draft);
  merged.models.push(structuredClone(merged.models[0]));
  merged.models[1].reviewEvidence[0].name = 'Sales <& "table">';
  const html = render(merged);
  assert.match(html, /href="#model-0-evidence-0" aria-label="View evidence E1:/);
  assert.match(html, /href="#model-1-evidence-0" aria-label="View evidence E1: Sales &lt;&amp; &quot;table&quot;&gt;"/);
  assert.match(html, /id="model-0-evidence-0"><summary><code>E1<\/code>/);
  assert.match(html, /id="model-1-evidence-0"><summary><code>E1<\/code>/);
  assert.match(html, /<code>context<\/code> User-provided business context \(not verified\)/);
  assert.doesNotMatch(html, /href="[^"]*"[^>]*><code>context<\/code>/);
});

test('category scope summarizes shared topics, limitations and unreviewed states', () => {
  const report = reviewReport(), draft = draftReview(report);
  const architecture = draft.models[0].areas.find(a => a.areaId === 'architecture');
  const shared = architecture.observations.find(o => o.topicId === 'filter-paths');
  shared.status = 'unavailable';
  shared.detail = 'Filter evidence unavailable; owner validation required.';
  const validation = draft.models[0].areas.find(a => a.areaId === 'validation');
  validation.observations[0].detail = 'Assessment-wide validation remains necessary.';
  const html = render(attachReview(report, draft));
  const category = id => html.split(`data-category="${id}"`)[1]
    .split(/data-category="|<details class="coverage assessment-validation"/)[0];
  for (const id of ['semantic-model', 'dax']) {
    assert.match(category(id), /Evidence unavailable: filter paths\./);
    assert.match(category(id), /Needs owner validation:/);
  }
  assert.match(category('semantic-model'), /data grain and table roles/);
  assert.doesNotMatch(category('dax'), /data grain and table roles/);
  assert.equal(attachReview(report, draft).models[0].contextualReview.areas.find(a => a.areaId === 'architecture').observations.find(o => o.topicId === 'filter-paths').detail, shared.detail);
  assert.equal((html.match(/Assessment-wide validation remains necessary\./g) ?? []).length, 1);
  assert.equal((html.match(/class="coverage assessment-validation"/g) ?? []).length, 1);
  assert.doesNotMatch(html.split('class="coverage assessment-validation"')[1].split('</details>')[0], /<strong>reviewed:<\/strong>/);
  const unreviewed = render(report);
  for (const id of ['ai-readiness', 'semantic-model', 'dax']) {
    const section = unreviewed.split(`data-category="${id}"`)[1]
      .split(/data-category="|<details class="coverage assessment-validation"/)[0];
    assert.match(section, /Not reviewed:/);
    assert.doesNotMatch(section, /Reviewed:/);
  }
});

test('review rejects fabricated refs, unsafe links, incomplete coverage and mismatched captures', () => {
  const report = reviewReport();
  for (const change of [
    d => { d.runId = 'wrong'; },
    d => { d.models.push(d.models[0]); },
    d => { d.models[0].areas.pop(); },
    d => { d.models[0].areas[1].areaId = 'context'; },
    d => { d.models[0].areas[0].status = 'passed'; },
    d => { d.models[0].id = O; },
    d => { d.models[0].areas[0].status = 'reviewed with recommendations'; },
    d => { d.models[0].areas[0].recommendations = [{ title: 'Unresolved but recommends a change' }]; },
  ]) {
    const draft = draftReview(report);
    change(draft);
    assert.throws(() => attachReview(report, draft));
  }
  for (const [ref, url] of [['invented', AREAS[0].documentationUrl], ['E1', 'javascript:alert(1)'],
    ['E1', 'https://learn.microsoft.com.evil.example/article'], ['E1', 'https://user@learn.microsoft.com/article'],
    ['E1', 'https://learn.microsoft.com/'], ['E1', undefined]]) {
    const draft = draftReview(report), area = draft.models[0].areas[0];
    area.status = 'reviewed with recommendations';
    area.observations[0] = { topicId: 'question-coverage', status: 'reviewed', detail: 'Scoped evidence review.', evidenceRefs: ['E1'] };
    area.recommendations = [{ title: 'Review', category: 'ai-readiness', evidenceRefs: [ref], reason: 'Reason',
      recommendation: 'Owner review', documentationUrl: url }];
    assert.throws(() => attachReview(report, draft));
  }
  assert.throws(() => attachReview({ ...report, schemaVersion: '3.0' }, draftReview(report)));
});

test('review categories require one explicit primary topic and retain unclassified legacy recommendations', () => {
  const report = reviewReport(), draft = draftReview(report);
  const area = draft.models[0].areas.find(a => a.areaId === 'architecture');
  area.status = 'reviewed with recommendations';
  area.observations[0] = { topicId: area.observations[0].topicId, status: 'reviewed', detail: 'Reviewed model evidence.', evidenceRefs: ['E1'] };
  const rec = { title: 'Legacy recommendation', reason: 'Review the evidence.', recommendation: 'Confirm with owner.',
    evidenceRefs: ['E1'], documentationUrl: AREAS[0].documentationUrl };
  area.recommendations = [rec];
  assert.throws(() => attachReview(report, draft), /primary category/);
  rec.category = 'unknown';
  assert.throws(() => attachReview(report, draft), /primary category/);
  delete rec.category;
  const legacy = attachReview({ ...report, reviewContractVersion: 2 }, draft);
  const html = render(legacy);
  assert.match(html, /data-category="uncategorized"/);
  assert.match(html, /older recommendations do not have a recorded primary category/);
  assert.equal(html.split('<h4>Legacy recommendation</h4>').length - 1, 1);
  rec.category = 'dax';
  const current = attachReview(report, draft);
  assert.equal(current.models[0].contextualReview.areas.find(a => a.areaId === 'architecture').recommendations[0].category, 'dax');
  assert.match(render(current), /<strong>Finding:<\/strong> Review the evidence\./);
  assert.doesNotMatch(render(current), /<strong>Why it matters:<\/strong>/);
  rec.impact = ' ';
  assert.throws(() => attachReview(report, draft), /Recommendation impact/);
  assert.doesNotMatch(render(current), /data-category="uncategorized"/);
});

test('relationship type and sort checks state exactly what metadata establishes', () => {
  const raw = baseModel();
  raw.model.tables[0].columns[0].sortByColumn = 'Missing';
  raw.model.tables.push({ name: 'Dimension', columns: [{ name: 'Amount', dataType: 'string' }] });
  raw.model.relationships = [{ name: 'Link', fromTable: 'Sales', fromColumn: 'Amount', toTable: 'Dimension', toColumn: 'Amount' }];
  const scanned = () => assess(normalizeModel({ 'model.bim': JSON.stringify(raw) }));
  assert.equal(result(scanned(), '706').result, 'issue detected');
  assert.match(result(scanned(), '706').objects[0].name, /decimal.*string/);
  assert.equal(result(scanned(), '707').result, 'issue detected');
  raw.model.tables[1].columns[0].dataType = 'DECIMAL';
  assert.equal(result(scanned(), '706').result, 'no issue detected');
  delete raw.model.tables[1].columns[0].dataType;
  assert.equal(result(scanned(), '706').result, 'not applicable');
  assert.match(result(scanned(), '706').evidence, /1 were not comparable/);
  raw.model.tables[1].columns[0].dataType = ' ';
  assert.equal(result(scanned(), '706').result, 'not applicable');
  raw.model.tables[0].columns[0].sortByColumn = 'Amount';
  assert.equal(result(scanned(), '707').result, 'issue detected');
  raw.model.tables[0].columns.push({ name: 'Order', dataType: 'int64' });
  raw.model.tables[0].columns[0].sortByColumn = 'Order';
  assert.equal(result(scanned(), '707').result, 'no issue detected');
  delete raw.model.tables[0].columns[0].sortByColumn;
  assert.equal(result(scanned(), '707').result, 'not applicable');
});

test('expanded review metadata rejects malformed types rather than silently dropping them', () => {
  for (const [field, value] of [['isKey', 'true'], ['dataType', 1], ['sortByColumn', {}], ['dataCategory', []], ['formatString', false]]) {
    const raw = baseModel();
    raw.model.tables[0].columns[0][field] = value;
    assert.throws(() => normalizeModel({ 'model.bim': JSON.stringify(raw) }));
  }
  const raw = baseModel();
  raw.model.tables[0].measures[0].displayFolder = { unexpected: true };
  assert.throws(() => normalizeModel({ 'model.bim': JSON.stringify(raw) }), /displayFolder/);
});

test('review packet preserves calculated metadata without exporting partitions or connections', () => {
  const raw = baseModel(), table = raw.model.tables[0];
  table.columns[0] = { ...table.columns[0], isKey: true, dataCategory: 'Currency', sortByColumn: 'Sort',
    expression: '1', type: 'calculated' };
  table.measures[0].formatStringDefinition = { expression: '"0.00"' };
  table.measures[0].displayFolder = 'Revenue\\Core';
  table.calculationGroup = { calculationItems: [{ name: 'YTD', description: 'Year to date.', expression: 'SELECTEDMEASURE()' }] };
  const packet = assess(normalizeModel({ 'model.bim': JSON.stringify(raw) })).reviewEvidence;
  assert.equal(packet.find(e => e.kind === 'column').metadata.sortByColumn, 'Sort');
  assert.equal(packet.find(e => e.kind === 'column').metadata.expression, '1');
  assert.equal(packet.find(e => e.kind === 'column').metadata.isKey, true);
  assert.equal(packet.find(e => e.kind === 'measure').metadata.dynamicFormatExpression, '"0.00"');
  assert.equal(packet.find(e => e.kind === 'measure').metadata.displayFolder, 'Revenue\\Core');
  assert.equal(packet.find(e => e.kind === 'table').metadata.isCalculationGroup, true);
  assert.equal(packet.find(e => e.kind === 'table').metadata.calculationItemsReturned, true);
  assert.equal(packet.find(e => e.kind === 'table').metadata.calculationItems[0].expression, 'SELECTEDMEASURE()');
  assert.ok(!JSON.stringify(packet).includes('partitions'));
  assert.ok(RUBRIC.modelingGuidance.url.includes(RUBRIC.modelingGuidance.revision));
});

test('captured DAX expressions remain review evidence without function-name findings', () => {
  const expressions = [
    'SUM(Sales[Amount]) / 100',
    'CALCULATE([Total], FILTER(Sales, Sales[Amount] > 0))',
    'DIVIDE([Total], [Count])',
  ];
  const results = expressions.map(expression => {
    const raw = baseModel();
    raw.model.tables[0].measures[0].expression = expression;
    const assessed = assess(normalizeModel({ 'model.bim': JSON.stringify(raw) }));
    assert.equal(assessed.reviewEvidence.find(item => item.kind === 'measure').metadata.expression, expression);
    return assessed.findings.map(({ checkId, result }) => ({ checkId, result }));
  });
  assert.deepEqual(results[1], results[0]);
  assert.deepEqual(results[2], results[0]);
});

test('modeling evidence distinguishes ordinary tables, omitted items and empty calculation groups', () => {
  const raw = baseModel();
  raw.model.tables.push(
    { name: 'Omitted items', calculationGroup: {} },
    { name: 'Empty group', calculationGroup: { calculationItems: [] } },
  );
  const packet = assess(normalizeModel({ 'model.bim': JSON.stringify(raw) })).reviewEvidence;
  const table = name => packet.find(e => e.kind === 'table' && e.name === name).metadata;
  assert.equal(table('Sales').isCalculationGroup, false);
  assert.equal(table('Omitted items').isCalculationGroup, true);
  assert.equal(table('Omitted items').calculationItemsReturned, false);
  assert.equal(table('Empty group').isCalculationGroup, true);
  assert.equal(table('Empty group').calculationItemsReturned, true);
  assert.deepEqual(table('Empty group').calculationItems, []);
  assert.equal(packet.find(e => e.kind === 'measure').metadata.displayFolder, null);
});

const businessQuestions = () => [{ id: 'Q1', question: 'Show total by customer', metric: 'Total',
  grouping: 'Customer', dateBasis: 'unspecified', filters: 'unspecified' }];

test('business questions are bounded context, not executable queries or model input', () => {
  assert.deepEqual(readQuestions(JSON.stringify(businessQuestions())), businessQuestions());
  for (const input of [[], {}, [...businessQuestions(), ...businessQuestions()], [{ id: 'Q1', question: 'Incomplete' }],
    [{ ...businessQuestions()[0], filters: '' }], Array.from({ length: 101 }, (_, i) => ({ ...businessQuestions()[0], id: `Q${i}` }))]) {
    assert.throws(() => readQuestions(JSON.stringify(input)));
  }
  assert.throws(() => readQuestions(JSON.stringify([{ ...businessQuestions()[0], filters: 'password=SensitiveExampleValue' }])), /Possible credential/);
});

test('reviews cannot claim topic coverage with generic status or invented evidence', () => {
  const report = reviewReport();
  for (const change of [
    d => { delete d.models[0].areas[1].observations; },
    d => { d.models[0].areas[1].observations.pop(); },
    d => { d.models[0].areas[1].observations[1].topicId = 'grain-and-roles'; },
    d => { d.models[0].areas[1].observations[0].evidenceRefs = ['invented']; },
    d => { d.models[0].areas[1].status = 'reviewed without recommendations'; },
    d => { Object.assign(d.models[0].areas[1].observations[0], { status: 'reviewed', evidenceRefs: ['context'] }); },
    d => { d.models[0].areas[1].observations[0].detail = ''; },
  ]) {
    const draft = draftReview(report);
    change(draft);
    assert.throws(() => attachReview(report, draft));
  }
  assert.throws(() => attachReview({ ...report, reviewContractVersion: undefined }, draftReview(report)));
  const draft = draftReview(report), area = draft.models[0].areas[1];
  area.status = 'reviewed without recommendations';
  Object.assign(area.observations[0], { status: 'reviewed', detail: 'Table purpose observed; grain is not established by a name.', evidenceRefs: ['E1'] });
  const enriched = attachReview(report, draft);
  assert.equal(enriched.models[0].contextualReview.areas[1].observations[0].evidenceRefs[0], 'E1');
  assert.ok(render(enriched).includes('Reviewed: data grain and table roles'));
  area.status = 'unavailable';
  assert.throws(() => attachReview(report, draft), /unavailable area/);
});

test('review model identities stay workspace-scoped and do not mutate captured evidence', () => {
  const report = reviewReport();
  report.models.push({ ...structuredClone(report.models[0]), workspaceId: O });
  const before = JSON.stringify(report);
  const draft = draftReview(report);
  assert.equal(attachReview(report, draft).models.length, 2);
  assert.equal(JSON.stringify(report), before);
  draft.models[1].workspaceId = W;
  assert.throws(() => attachReview(report, draft), /duplicate/);
});

test('question mapping covers exact owner questions and preserves unresolved dimensions', () => {
  const report = reviewReport();
  report.context.questions = businessQuestions();
  const draft = draftReview(report);
  const mapping = { questionId: 'Q1', status: 'needs clarification', evidenceRefs: ['E1'],
    detail: 'Customer grouping and date basis cannot be established from the captured single-table model.',
    mapping: { metric: 'Sales[Total]', grouping: 'Customer field not available', dateBasis: 'Owner must specify', filters: 'Owner must specify' } };
  assert.throws(() => attachReview(report, draft), /every supplied business question/);
  draft.models[0].questionCoverage = [mapping];
  const output = attachReview(report, draft);
  assert.equal(output.models[0].contextualReview.questionCoverage[0].status, 'needs clarification');
  assert.ok(!render(output).includes('<h4>Questions the model should answer</h4>'));
  assert.ok(!render(output).includes('This saved review does not include a plain-language action summary.'));
  assert.ok(!('explanation' in output.models[0].contextualReview.questionCoverage[0]));
  mapping.explanation = {
    summary: 'The date basis is unspecified. <script>untrusted</script>',
    impact: 'The answer might use a different reporting period.',
    action: 'Ask the owner which date and period to use.',
    validation: 'Compare the clarified question with a trusted result.',
  };
  const friendly = attachReview(report, draft);
  assert.deepEqual(friendly.models[0].contextualReview.questionCoverage[0].explanation, mapping.explanation);
  const html = render(friendly);
  assert.ok(!html.includes('Clarify the business question'));
  assert.ok(!html.includes('How to test the answer'));
  assert.ok(!html.includes('<script>untrusted</script>'));
  assert.ok(!html.includes('<details class="coverage business-question">'));
  const unavailable = structuredClone(draft);
  unavailable.models[0].questionCoverage[0].status = 'unavailable';
  assert.equal(attachReview(report, unavailable).models[0].contextualReview.questionCoverage[0].status, 'unavailable');
  assert.deepEqual(output.context.questions, report.context.questions);
  for (const change of [
    m => { m.questionId = 'unknown'; },
    m => { m.status = 'passed'; },
    m => { delete m.mapping.dateBasis; },
    m => { m.evidenceRefs = ['fabricated']; },
    m => { m.status = 'mapped'; m.evidenceRefs = ['context']; },
    m => { m.explanation = null; },
    m => { m.explanation = []; },
    m => { delete m.explanation.action; },
    m => { m.explanation.impact = ' '; },
    m => { m.explanation.validation = 42; },
    m => { m.explanation.summary = 'x'.repeat(20001); },
  ]) {
    const invalid = structuredClone(draft);
    change(invalid.models[0].questionCoverage[0]);
    assert.throws(() => attachReview(report, invalid));
  }
});

test('model-specific business questions replace run questions without leaking across model identities', () => {
  const report = reviewReport();
  report.context.questions = businessQuestions();
  report.models.push({ ...structuredClone(report.models[0]), workspaceId: O });
  const local = workspace => [{ ...businessQuestions()[0], id: 'local',
    question: workspace === W ? 'What is the first model total? <script>untrusted</script>' : 'What is the second model total?' }];
  for (const m of report.models) m.businessQuestions = local(m.workspaceId);
  const draft = draftReview(report);
  for (const entry of draft.models) entry.questionCoverage = [{
    questionId: 'local', status: 'needs clarification', evidenceRefs: ['E1'],
    detail: 'Owner must confirm intended dates and grouping.',
    mapping: { metric: 'Captured measure candidate.', grouping: 'Owner must specify.',
      dateBasis: 'Owner must specify.', filters: 'Owner must specify.' },
  }];
  const output = attachReview(report, draft);
  const html = render(output);
  assert.ok(!html.includes('What is the first model total?'));
  assert.ok(!html.includes('What is the second model total?'));
  assert.ok(!html.includes('<script>untrusted</script>'));
  assert.ok(!html.includes(escapeHtml(report.context.questions[0].question)));
  assert.deepEqual(output.models.map(m => m.businessQuestions), report.models.map(m => m.businessQuestions));
  for (const invalid of [null, {}, [], [{ id: 'invalid' }]]) {
    const changed = structuredClone(report);
    changed.models[0].businessQuestions = invalid;
    assert.throws(() => attachReview(changed, draft));
  }
  const wrong = structuredClone(draft);
  wrong.models[1].questionCoverage[0].questionId = report.context.questions[0].id;
  assert.throws(() => attachReview(report, wrong), /business question/);
});

test('local input flags are rejected before collection or output creation', async t => {
  const dir = await temp(t);
  let called = false;
  const client = {
    list: async () => { called = true; throw Error('Must not collect'); },
    request: async () => { called = true; throw Error('Must not collect'); },
  };
  for (const command of ['scan', 'discover']) {
    for (const flag of ['--questions', '--inventory', '--input']) {
      const output = path.join(dir, `${command}-${flag.slice(2)}`);
      await assert.rejects(() => main([command, '--tenant', W, '--workspace', W, flag, path.join(dir, 'input.json'), '--out', output], { client }), /Unknown option/);
      await assert.rejects(() => access(output));
    }
  }
  assert.equal(called, false);
});

test('configured-by lookup records missing, denied, mismatched and admin fallback results', async () => {
  const scenarios = [
    { response: response({ id: M }), expected: 'not returned', detail: /did not return configuredBy/ },
    { response: response({}, 403), expected: 'unavailable', detail: /HTTP 403/ },
    { response: response({ id: O, configuredBy: 'wrong@example.invalid' }), expected: 'unavailable', detail: /mismatched model ID/ },
    { response: response({ id: M, configuredBy: 123 }), expected: 'unavailable', detail: /invalid configuredBy/ },
  ];
  for (const scenario of scenarios) {
    const item = { id: M, workspaceId: W, captureStatus: 'SUCCESS' };
    const result = (await collectConfiguredBy(api(async () => scenario.response), [item])).get(item);
    assert.equal(result.status, scenario.expected);
    assert.match(result.detail, scenario.detail);
    assert.equal(result.value, undefined);
  }
  const item = { id: M, workspaceId: W, captureStatus: 'SUCCESS', governance: { configuredBy: 'admin@example.invalid' } };
  const fallback = (await collectConfiguredBy(api(async () => response({}, 403)), [item])).get(item);
  assert.equal(fallback.value, 'admin@example.invalid');
  assert.equal(fallback.source, 'Power BI admin discovery');
  assert.match(fallback.detail, /HTTP 403/);
});

test('scan displays configured-by for selected models using the non-admin dataset API', async t => {
  const dir = await temp(t), output = path.join(dir, 'report'), calls = [];
  const client = api(async url => {
    calls.push(url);
    if (url.endsWith(`/groups/${W}/datasets/${M}`)) return response({ id: M, configuredBy: 'owner+<test>@example.invalid' });
    if (url.endsWith(`/v1/workspaces/${W}`)) return response({ id: W, displayName: 'Sales workspace' });
    if (url.includes('getDefinition')) return response(definition(parts()));
    return response({ value: [{ id: M, displayName: 'Sales' }, { id: O, displayName: 'Other' }] });
  });
  assert.equal(await main(['scan', '--tenant', W, '--workspace', W, '--model', M, '--out', output], { client }), 0);
  const report = JSON.parse(await readFile(path.join(output, 'assessment.json'), 'utf8'));
  assert.deepEqual(report.models[0].configuredBy, {
    status: 'captured', value: 'owner+<test>@example.invalid', source: 'Power BI workspace dataset API',
  });
  const html = await readFile(path.join(output, 'index.html'), 'utf8');
  assert.match(html, /Configured by:<\/strong> owner\+&lt;test&gt;@example\.invalid/);
  assert.match(html, /Confirm the accountable business owner separately/);
  assert.ok(!calls.some(url => url.includes('/admin/') || url.includes(`/datasets/${O}`)));
});

test('scan keeps successful definitions and reports missing configured-by metadata', async t => {
  const dir = await temp(t);
  for (const [label, datasetResponse, expected] of [
    ['missing', response({ id: M }), /did not return configuredBy/],
    ['denied', response({}, 403), /lookup failed: HTTP 403/],
  ]) {
    const output = path.join(dir, label);
    const client = api(async url => {
      if (url.endsWith(`/groups/${W}/datasets/${M}`)) return datasetResponse;
      if (url.endsWith(`/v1/workspaces/${W}`)) return response({ id: W, displayName: 'Sales workspace' });
      if (url.includes('getDefinition')) return response(definition(parts()));
      return response({ value: [{ id: M, displayName: 'Sales' }] });
    });
    assert.equal(await main(['scan', '--tenant', W, '--workspace', W, '--out', output], { client }), 0);
    const report = JSON.parse(await readFile(path.join(output, 'assessment.json'), 'utf8'));
    assert.equal(report.models[0].captureStatus, 'SUCCESS');
    assert.match(report.models[0].configuredBy.detail, expected);
    assert.match(await readFile(path.join(output, 'index.html'), 'utf8'), expected);
  }
});

test('scan governance enrichment uses live admin APIs only within approved workspaces', async t => {
  const dir = await temp(t), output = path.join(dir, 'report'), calls = [];
  const client = api(async (url, options) => {
    calls.push(url);
    if (url.endsWith(`/v1/workspaces/${W}`)) return response({ id: W, displayName: 'Sales workspace' });
    if (url.endsWith('getInfo')) {
      assert.deepEqual(JSON.parse(options.body), { workspaces: [W] });
      return response({ id: O }, 202);
    }
    if (url.includes('scanStatus')) return response({ status: 'Succeeded' });
    if (url.includes('scanResult')) return response({ workspaces: [
      { id: W, datasets: [{ id: M, name: 'Sales', endorsementDetails: { endorsement: 'Certified' } }] },
      { id: O, datasets: [{ id: O, name: 'Out of scope' }] },
    ] });
    if (url.includes('getDefinition')) return response(definition(parts()));
    return response({ value: [{ id: M, displayName: 'Sales' }] });
  });
  assert.equal(await main(['scan', '--tenant', W, '--workspace', W, '--include-governance', '--out', output], { client }), 0);
  const report = JSON.parse(await readFile(path.join(output, 'assessment.json'), 'utf8'));
  assert.equal(report.models.length, 1);
  assert.match(report.models[0].customerValidation[0].evidence, /endorsement: Certified/);
  assert.deepEqual(report.errors, []);
  assert.ok(!calls.some(url => url.includes('/modified?') || url.includes(`/workspaces/${O}/`)));
  await assert.rejects(() => main(['discover', '--tenant', W, '--workspace', W, '--include-governance', '--out', path.join(dir, 'discovery')], { client }), /scope only/);
});

test('failed governance collection remains an explicit partial result while model collection continues', async t => {
  const dir = await temp(t), output = path.join(dir, 'report');
  const client = api(async url => {
    if (url.endsWith(`/v1/workspaces/${W}`)) return response({ id: W, displayName: 'Sales workspace' });
    if (url.endsWith('getInfo')) return response({}, 403);
    if (url.includes('getDefinition')) return response(definition(parts()));
    return response({ value: [{ id: M, displayName: 'Sales' }] });
  });
  assert.equal(await main(['scan', '--tenant', W, '--workspace', W, '--include-governance', '--out', output], { client }), 2);
  const report = JSON.parse(await readFile(path.join(output, 'assessment.json'), 'utf8'));
  assert.equal(report.models[0].captureStatus, 'SUCCESS');
  assert.equal(report.models[0].governance, undefined);
  assert.equal(report.errors[0].scope, W);
  assert.match(report.errors[0].detail, /Admin governance collection:.*403/);
});

test('invalid model scope is rejected before optional admin API collection', async t => {
  const dir = await temp(t);
  let called = false;
  await assert.rejects(() => main(['scan', '--tenant', W, '--workspace', W, '--workspace', O, '--model', M, '--include-governance', '--out', path.join(dir, 'report')], {
    client: { request: async () => { called = true; throw Error('Must not collect'); } },
  }), /exactly one workspace/);
  assert.equal(called, false);
  await assert.rejects(() => access(path.join(dir, 'report')));
});

test('review CLI enriches existing scan outputs locally without changing originals or failed targets', async t => {
  const dir = await temp(t), report = reviewReport();
  report.models.push({ id: O, workspaceId: W, name: 'Denied', captureStatus: 'FAILED', findings: [], error: '403' });
  const original = JSON.stringify(report);
  const assessment = path.join(dir, 'assessment.json'), recommendations = path.join(dir, 'review.json');
  await writeFile(assessment, original);
  await writeFile(recommendations, JSON.stringify(draftReview(report)));
  assert.equal(await reviewMain(['--verify', '--assessment', assessment]), 2);
  assert.match(render(report), /Preliminary scan: assistant review not completed/);
  const out = path.join(dir, 'reviewed');
  assert.equal(await reviewMain(['--assessment', assessment, '--recommendations', recommendations, '--out', out]), 0);
  assert.equal(await readFile(assessment, 'utf8'), original);
  const reviewed = JSON.parse(await readFile(path.join(out, 'assessment.json'), 'utf8'));
  assert.equal(reviewed.models[1].captureStatus, 'FAILED');
  assert.equal(reviewed.models[1].contextualReview, null);
  assert.equal(reviewed.models[0].contextualReview.areas.length, 8);
  assert.equal(await reviewMain(['--verify', '--assessment', path.join(out, 'assessment.json')]), 0);
  assert.doesNotMatch(render(reviewed), /Preliminary scan: assistant review not completed/);
  const missingReview = path.join(dir, 'missing-review.json');
  await writeFile(missingReview, JSON.stringify({
    ...reviewed, models: [reviewed.models[0], { ...reviewed.models[0], id: O, contextualReview: null }],
  }));
  assert.equal(await reviewMain(['--verify', '--assessment', missingReview]), 2);
  await assert.rejects(() => reviewMain(['--verify', '--assessment', assessment, '--out', out]), /cannot be combined/);
  reviewed.models[0].contextualReview.areas[0].observations.pop();
  const malformed = path.join(dir, 'malformed-review.json');
  await writeFile(malformed, JSON.stringify(reviewed));
  await assert.rejects(() => reviewMain(['--verify', '--assessment', malformed]), /observation for every/);
  const noModels = path.join(dir, 'no-models.json');
  await writeFile(noModels, JSON.stringify({ ...report, models: [report.models[1]] }));
  assert.equal(await reviewMain(['--verify', '--assessment', noModels]), 2);
  await assert.rejects(() => reviewMain(['--assessment', assessment, '--recommendations', recommendations, '--out', out]), /EEXIST/);
});
