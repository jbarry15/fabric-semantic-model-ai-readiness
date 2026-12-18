import { mkdir, writeFile, rm, rmdir } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { renderModelMap, modelMapStyles, initializeModelMaps } from './model-map.mjs';
import { RECOMMENDATION_CATEGORIES, AI_ENVIRONMENT_FOLLOW_UP } from './guidance.mjs';

const readinessLogo = readFileSync(new URL('./assets/readiness-logo.png', import.meta.url)).toString('base64');
const fabricLogo = readFileSync(new URL('./assets/fabric-logo.png', import.meta.url)).toString('base64');

export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const sourceLabel = source => {
  if (source === 'Fabric getDefinition (TMSL)') return 'Read from your semantic model in Fabric.';
  if (source === 'Bundled synthetic fixture; no tenant connection or scan') return 'Sample model for demonstration only. No Fabric tenant was accessed.';
  return source;
};

const COVERAGE_TOPICS = {
  'ai-readiness': {
    context: ['question-coverage'],
    naming: ['vocabulary-and-ambiguity'],
    descriptions: ['meaning-and-consistency', 'calculation-item-guidance'],
    instructions: ['metric-and-date-routing', 'model-contradictions'],
    schema: ['question-scope', 'dependency-limitations'],
    answers: ['available-answer-evidence'],
  },
  'semantic-model': {
    architecture: ['grain-and-roles', 'filter-paths', 'dates-and-sorting', 'measure-aggregation', 'units-and-formats'],
    naming: ['vocabulary-and-ambiguity'],
  },
  dax: {
    architecture: ['filter-paths', 'dates-and-sorting', 'measure-aggregation', 'units-and-formats'],
    descriptions: ['calculation-item-guidance'],
  },
};

const TOPIC_LABELS = {
  'question-coverage': 'business questions',
  'grain-and-roles': 'data grain and table roles',
  'filter-paths': 'filter paths',
  'dates-and-sorting': 'dates and sorting',
  'measure-aggregation': 'measure calculations and aggregation',
  'units-and-formats': 'units and formats',
  'vocabulary-and-ambiguity': 'business terminology',
  'meaning-and-consistency': 'description meaning and consistency',
  'calculation-item-guidance': 'calculation item guidance',
  'metric-and-date-routing': 'metric and date instructions',
  'model-contradictions': 'instruction conflicts',
  'question-scope': 'AI schema scope',
  'dependency-limitations': 'AI schema dependencies',
  'available-answer-evidence': 'available answer evidence',
};

const FINDING_EXPLANATIONS = {
  'SM-AI-103': ['The check flagged relationship settings that may allow filtering in both directions, use automatic filtering, or indicate a many-to-many relationship.', 'These settings can make filtering harder to follow, but may be intentional. The intended behavior needs owner review.'],
  'SM-AI-106': ['Some visible column names look like identifiers or keys.', 'People may see fields that are not useful for analysis. Names alone do not establish whether a field should be hidden.'],
  'SM-AI-201': ['Some visible names match a pattern that can look technical.', 'Unfamiliar names can make it harder to find and understand the right items. The naming pattern alone does not establish a problem.'],
  'SM-AI-202': ['Some visible tables, columns or measures have no description.', 'Without definitions, people and AI tools may have less context for interpreting an item. A description alone does not establish that its meaning is correct.'],
  'SM-AI-203': ['Some hidden model items are explicitly marked visible in the AI schema.', 'Review whether those items belong in the intended AI experience. Hiding an item is not a security control, and effective scope was not tested.'],
  'SM-AI-206': ['Some visible descriptions are longer than 200 characters.', 'Long descriptions are not necessarily wrong, but important context can be harder to find if it is buried.'],
  'SM-AI-301': ['No explicit measures were found in the captured model.', 'If business metrics are needed, measures can provide named calculations. This check does not establish which metrics are required.'],
  'SM-AI-307': ['Some visible numeric fields that look like IDs or codes are set to summarize automatically or have a default setting.', 'Summing identifiers or codes may not be meaningful. The owner should confirm whether to use Don’t summarize or an intentional aggregation such as count.'],
  'SM-AI-308': ['Some calculation groups have no column with a description.', 'Without guidance, people may not know when to use the available calculation choices. A description alone does not prove that usage is explained.'],
  'SM-AI-701': ['Some visible tables outside calculation groups have no relationship endpoint in the captured model.', 'A disconnected table may not filter with other tables through relationships. This can be intentional for parameter or measure tables.'],
  'SM-AI-702': ['Some hierarchies have no levels or refer to columns that were not found in their table.', 'The intended drill-down may need review. This check does not establish which business hierarchy is needed.'],
  'SM-AI-703': ['Some visible data columns have no declared data type in the captured definition.', 'The intended type needs confirmation. This check did not inspect values or establish a data-quality problem.'],
  'SM-AI-704': ['Some visible descriptions repeat the item name, ignoring case.', 'Repeating a name may not explain what an item means or how to use it. The check does not judge other descriptions.'],
  'SM-AI-705': ['Some measures have exactly the same nonempty formula text after trimming surrounding whitespace.', 'The measures may be redundant or intentional aliases. Matching text alone does not establish that they should be combined.'],
  'SM-AI-706': ['Some related columns declare different data types.', 'The difference merits review, but it does not prove the relationship or keys are invalid. Values and runtime behavior were not tested.'],
  'SM-AI-707': ['Some sort-by settings refer to a missing column or to the same column.', 'The intended ordering needs review. This check does not verify actual sort values or business ordering.'],
};

export function render(report) {
  const e = escapeHtml;
  const totals = { 'issue detected': 0, 'no issue detected': 0, 'not applicable': 0 };
  for (const m of report.models) for (const f of m.findings) totals[f.result]++;
  const failed = report.models.filter(m => m.captureStatus === 'FAILED').length;
  const partial = report.models.filter(m => m.captureStatus === 'PARTIAL').length;
  const firstModel = report.models[0];
  const firstCount = result => firstModel?.findings.filter(f => f.result === result).length ?? 0;
  const workspaceIds = [...new Set(report.models.map(m =>
    typeof m.workspaceId === 'string' && m.workspaceId.trim() ? m.workspaceId.trim() : null))];
  const workspaceIndex = m => workspaceIds.indexOf(
    typeof m.workspaceId === 'string' && m.workspaceId.trim() ? m.workspaceId.trim() : null);
  const workspaceLabel = id => {
    if (id === null) return 'Unknown workspace';
    const workspace = (report.workspaces ?? []).find(w => w.id === id);
    const model = report.models.find(m => m.workspaceId === id && typeof m.workspaceName === 'string' && m.workspaceName.trim());
    const name = workspace?.name || model?.workspaceName;
    return typeof name === 'string' && name.trim() && name.trim() !== id ? `${name.trim()} (${id})` : id;
  };
  const reviewCount = model => {
    if (!model?.contextualReview) return 'Not reviewed';
    const areas = model.contextualReview.areas ?? [];
    if (!areas.some(area => area.status === 'reviewed with recommendations' || area.status === 'reviewed without recommendations')) return 'Unavailable';
    return String(areas.reduce((count, area) => count + (area.recommendations?.length ?? 0), 0)
      + (model.contextualReview.reportReview?.recommendations?.length ?? 0));
  };
  const followUpTitles = {
    'Ownership, governance and approved reuse': 'Confirm ownership and intended use',
    'Business modeling context': 'Confirm business definitions and model design',
    'Prep for AI quality and agent scope': 'Review AI configuration for your intended experience',
    'Effective-user security and data handling': 'Review user access and data handling',
    'Current tenant, capacity and runtime prerequisites': 'Check your AI prerequisites',
    'Ground-truth runtime evaluation': 'Test AI answers against trusted results',
    'Remediation and release approval': 'Plan changes through your normal release process',
  };
  const badge = (text, tone = 'neutral') => `<span class="badge ${tone}">${e(text)}</span>`;
  const tone = result => result === 'issue detected' ? 'amber' : result === 'no issue detected' ? 'green' : 'neutral';
  const observationText = finding => {
    if (finding.result === 'no issue detected' && finding.checkId === 'SM-AI-206') {
      return 'No visible descriptions exceed 200 characters. This observation does not establish business suitability.';
    }
    if (finding.result === 'no issue detected') return `No issue detected for this check. ${finding.evidence}`;
    if (finding.result === 'not applicable') return finding.evidence;
    return finding.evidence;
  };
  const findingId = (i, id) => `finding-${i}-${id}`;
  const priority = report.models.flatMap((m, i) => m.findings.filter(f => f.result === 'issue detected')
    .map(f => ({ ...f, modelName: m.name, index: i })))
    .sort((a, b) => ['High', 'Medium', 'Low'].indexOf(a.severity) - ['High', 'Medium', 'Low'].indexOf(b.severity));
  const checklist = (items, scopeNotes = false) => `<div class="checklist">${items.map(item => `<details class="review-item">
    <summary><span>${e(scopeNotes ? followUpTitles[item.title] ?? item.title : item.title)}</span>${scopeNotes ? '' : item.mandatory ? badge('mandatory signoff', 'amber') : item.status ? badge('Pending', 'blue') : ''}</summary>
    <div class="detail-body"><p>${e(scopeNotes && item.title === 'Remediation and release approval' ? 'The assessment recommends changes but does not assign owners, apply fixes or manage releases. Use your normal change process.' : scopeNotes && item.title === 'Current tenant, capacity and runtime prerequisites' && item.detail === 'Verify current supported licensing, tenant settings, capacity and indexing prerequisites in the customer environment.' ? AI_ENVIRONMENT_FOLLOW_UP : item.detail)}</p>${item.evidence ? `<p class="muted">Evidence: ${e(item.evidence)}</p>` : ''}${!scopeNotes && item.status ? `<p class="muted">Status: ${e(item.status)}</p>` : ''}${item.documentationUrl ? `<a class="learn-link" href="${e(item.documentationUrl)}" rel="noreferrer">Microsoft Learn &#8599;</a>` : ''}</div>
  </details>`).join('')}</div>`;
  const sections = report.models.map((m, i) => {
    const issues = m.findings.filter(f => f.result === 'issue detected').length;
    const recommendations = (m.contextualReview?.areas ?? []).flatMap((area, areaIndex) =>
      (area.recommendations ?? []).map((rec, recIndex) => ({ ...rec, areaId: area.areaId, reviewId: `recommendation-${i}-${areaIndex}-${recIndex}` })));
    const uncategorized = recommendations.filter(rec => !RECOMMENDATION_CATEGORIES.some(category => category.id === rec.category));
    const categories = [...RECOMMENDATION_CATEGORIES, ...(uncategorized.length ? [{ id: 'uncategorized', title: 'Uncategorized recommendations' }] : [])];
    const reviewScope = topicGroups => {
      if (!topicGroups) return '';
      const groups = { reviewed: [], 'requires owner validation': [], unavailable: [], 'not reviewed': [] };
      for (const [areaId, topics] of Object.entries(topicGroups)) {
        const area = m.contextualReview?.areas.find(r => r.areaId === areaId);
        for (const topic of topics) {
          const observation = area?.observations?.find(o => o.topicId === topic);
          const status = observation?.status ?? 'not reviewed';
          groups[status].push(TOPIC_LABELS[topic]);
        }
      }
      const labels = { reviewed: 'Reviewed', 'requires owner validation': 'Needs owner validation', unavailable: 'Evidence unavailable', 'not reviewed': 'Not reviewed' };
      return `<p class="review-scope"><strong>Review scope:</strong> ${Object.entries(groups).filter(([, topics]) => topics.length).map(([status, topics]) => `${labels[status]}: ${e(topics.join(', '))}.`).join(' ')}</p>`;
    };
    const recommendationCards = categories.map(category => {
      const items = category.id === 'uncategorized' ? uncategorized : recommendations.filter(rec => rec.category === category.id);
      const count = reviewCount(m);
      const label = count === 'Not reviewed' || count === 'Unavailable' ? count : `${items.length} recommendation${items.length === 1 ? '' : 's'}`;
      const topicGroups = COVERAGE_TOPICS[category.id];
      return `<details class="coverage business-question review-area recommendation-category" data-category="${e(category.id)}"><summary><span class="result-dot ${items.length ? 'amber' : 'neutral'}" aria-hidden="true"></span><span class="question-title review-title">${e(category.title)}</span>${badge(label, items.length ? 'amber' : 'neutral')}<span class="question-chevron review-chevron" aria-hidden="true"><img src="data:image/png;base64,${fabricLogo}" alt="" width="18" height="18"></span></summary><div class="detail-body">${category.id === 'uncategorized' ? '<p>These older recommendations do not have a recorded primary category. They have not been classified automatically.</p>' : ''}
        ${reviewScope(topicGroups)}
        ${items.length ? items.map(rec => `<article class="config-card" id="${e(rec.reviewId)}"><h4>${e(rec.title)}</h4><p><strong>${rec.impact ? 'What we found' : 'Finding'}:</strong> ${e(rec.reason)}</p>${rec.impact ? `<p><strong>Why it matters:</strong> ${e(rec.impact)}</p>` : ''}<p><strong>Suggested action:</strong> ${e(rec.recommendation)}</p><details class="coverage recommendation-evidence"><summary>Supporting evidence</summary><div class="detail-body"><p>Evidence: ${rec.evidenceRefs.map(ref => {
          const evidenceIndex = (m.reviewEvidence ?? []).findIndex(item => item.ref === ref);
          const evidence = m.reviewEvidence?.[evidenceIndex];
          const label = ref === 'context' ? 'User-provided business context (not verified)' : evidence?.name;
          return `${evidence ? `<a class="evidence-link" href="#model-${i}-evidence-${evidenceIndex}" aria-label="View evidence ${e(ref)}: ${e(label)}"><code>${e(ref)}</code></a>` : `<code>${e(ref)}</code>`} ${e(label)}`;
        }).join('; ')}</p><small>${e(rec.route)}</small><a class="learn-link" href="${e(rec.documentationUrl)}" rel="noreferrer">Official documentation &#8599;</a></div></details></article>`).join('') : '<p>No recommendations are listed in this category. This is not a pass; review the coverage and limitations.</p>'}
      </div></details>`;
    }).join('');
    const reportMetadata = m.reportMetadata;
    const reportReview = m.contextualReview?.reportReview;
    const reportLabel = reportMetadata?.status === 'demo' ? 'Fictional example'
      : reportReview?.status === 'reviewed' ? `${reportReview.recommendations.length} recommendation${reportReview.recommendations.length === 1 ? '' : 's'}`
      : reportMetadata?.status === 'partial' ? 'Partly available' : 'Not reviewed';
    const reportTone = reportReview?.recommendations?.length ? 'amber' : 'neutral';
    const assistantPrompts = m.contextualReview?.suggestedTestPrompts;
    const prompts = Array.isArray(assistantPrompts) ? assistantPrompts
      : Array.isArray(m.suggestedTestPrompts) ? m.suggestedTestPrompts : [];
    const promptCategories = [
      ['common', 'Common questions'],
      ['ambiguous', 'Ambiguous questions'],
      ['edge', 'Edge cases'],
    ];
    const testPrompts = `<div class="subsection"><details class="coverage business-question test-prompts"><summary><span class="result-dot neutral" aria-hidden="true"></span><span class="question-title review-title">Suggested test prompts</span>${badge(`${prompts.length} suggestion${prompts.length === 1 ? '' : 's'}`)}<span class="question-chevron review-chevron" aria-hidden="true"><img src="data:image/png;base64,${fabricLogo}" alt="" width="18" height="18"></span></summary><div class="detail-body">
      <p class="section-note">${Array.isArray(assistantPrompts) ? 'Assistant-generated suggestions based on available evidence and approved context.' : 'Starting-point templates based on visible model metadata.'}
      Review and adapt these prompts, including any bracketed placeholders, before using them in your chosen AI experience.
      Confirm object availability and relationships, define the expected measure, grouping, dates and filters, and compare responses with trusted results.
      These prompts have not been run or verified and are not findings or verified answers.</p>
      ${prompts.length ? promptCategories.map(([category, title]) => {
        const items = prompts.filter(prompt => prompt.category === category);
        return items.length ? `<h4>${title}</h4><ul>${items.map(prompt => `<li>${e(prompt.text)} <small class="muted">(${e(prompt.evidenceRefs.join(', '))})</small></li>`).join('')}</ul>` : '';
      }).join('') : '<p>No prompts were suggested from the available evidence. Ask the model owner for representative questions.</p>'}
      <a class="learn-link" href="https://learn.microsoft.com/en-us/power-bi/create-reports/copilot-evaluate-data#start-with-focused-business-questions" rel="noreferrer">Microsoft guidance on focused business questions &#8599;</a></div></details></div>`;
    const reportMetadataCard = `<details class="coverage business-question review-area recommendation-category" data-category="report-metadata"><summary><span class="result-dot ${reportTone}" aria-hidden="true"></span><span class="question-title review-title">Report context</span>${badge(reportLabel, reportTone)}<span class="question-chevron review-chevron" aria-hidden="true"><img src="data:image/png;base64,${fabricLogo}" alt="" width="18" height="18"></span></summary><div class="detail-body"><span id="report-${i}-context"></span>
      ${reportMetadata?.status === 'demo' ? `<p>Fictional illustration only.</p>${(reportMetadata.reports ?? []).map(item => `<article class="config-card"><h4>${e(item.name)}</h4><p><strong>Page:</strong> ${e(item.page)} &middot; <strong>Visual:</strong> ${e(item.visual)}</p><p><strong>Subtitle:</strong> ${e(item.subtitle)}</p><p><strong>Configured fields:</strong> ${(item.fields ?? []).map(field => `<code>${e(field)}</code>`).join(', ')}</p><p><strong>Potential grounding:</strong> ${e(item.observation)}</p><p class="muted">The report author’s configuration is context, not a verified business definition.</p></article>`).join('')}` : reportMetadata ? `<p>Report workspaces searched: ${e(reportMetadata.workspaceIds.join(', '))}. Reports in other workspaces were not searched. Configured fields are context, not verified business definitions; visual results were not executed.</p>${(reportMetadata.limitations ?? []).map(note => `<p class="callout error">${e(note)}</p>`).join('')}${reportReview ? `<p><strong>Review:</strong> ${e(reportReview.detail)}</p>${reportReview.recommendations.map(rec => `<article class="config-card"><h4>${e(rec.title)}</h4><p>${e(rec.reason)}</p><p><strong>Suggested action:</strong> ${e(rec.recommendation)}</p><p>Evidence: ${rec.evidenceRefs.map(ref => `<a href="#report-${i}-${e(ref)}"><code>${e(ref)}</code></a>`).join(', ')}</p><a class="learn-link" href="${e(rec.documentationUrl)}" rel="noreferrer">Microsoft Learn &#8599;</a></article>`).join('')}` : '<p>AI review of report evidence has not been performed.</p>'}${reportMetadata.reports.length ? reportMetadata.reports.map(item => `<article class="config-card" id="report-${i}-${e(item.ref)}"><h4>${e(item.name ?? item.id)} <code>${e(item.ref)}</code></h4><p>Report workspace: ${e(item.workspaceId)}</p>${item.status !== 'captured' ? `<p>${e(item.detail)}</p>` : `<p><strong>Description:</strong> ${e(item.description ?? 'Not returned')}</p>${item.pages.map(page => `<h4>${e(page.name)}</h4>${page.visuals.map(visual => `<div class="coverage-row" id="report-${i}-${e(visual.ref)}"><strong>${e(visual.title.value ?? visual.title.status)}</strong> <code>${e(visual.ref)}</code><p>Subtitle: ${e(visual.subtitle.value ?? visual.subtitle.status)} &middot; Visual type: ${e(visual.type)}</p><p>Configured fields: ${visual.fields.length ? visual.fields.map(field => `<code>${e(field.table)}[${e(field.name)}]</code> (${e(field.kind)}, ${e(field.role)})`).join(', ') : 'None captured'}</p>${visual.unsupportedBindings ? `<p>${visual.unsupportedBindings} field bindings could not be interpreted.</p>` : ''}</div>`).join('')}`).join('')}${item.unmatchedVisuals ? `<p>${item.unmatchedVisuals} visuals could not be interpreted.</p>` : ''}`}</article>`).join('') : '<p>No matching reports were found in the accessible, selected workspaces; other workspaces were not searched.</p>'}` : '<p>Report metadata collection was not requested. No linked reports were reviewed.</p>'}
    </div></details>`;
    return `<section class="model-section panel" id="model-${i}" data-model="${i}" data-capture="${e(m.captureStatus)}" data-followups="${m.customerValidation?.length ?? 0}" data-ai-recommendations="${e(reviewCount(m))}"${i ? ' hidden' : ''}>
      <header class="section-head model-heading"><div class="min-width"><p class="eyebrow">MODEL ASSESSMENT ${i + 1}</p><h2>${e(m.name)}</h2><p class="muted source">${e(sourceLabel(m.source))}</p>${m.captureStatus !== 'FAILED' ? `<p class="muted source"><strong>Configured by:</strong> ${m.configuredBy?.status === 'captured' ? `${e(m.configuredBy.value)} (${e(m.configuredBy.source)}). Confirm the accountable business owner separately.` : e(m.configuredBy?.detail ?? 'Not captured in this report.')}${m.configuredBy?.status === 'captured' && m.configuredBy.detail ? ` ${e(m.configuredBy.detail)}` : ''}</p>` : ''}</div>${badge(m.captureStatus === 'SUCCESS' ? 'Capture complete' : m.captureStatus === 'PARTIAL' ? 'Capture incomplete' : 'Capture failed', m.captureStatus === 'FAILED' ? 'red' : m.captureStatus === 'PARTIAL' ? 'amber' : 'green')}</header>${m.captureStatus !== 'FAILED' && !m.contextualReview ? '\n      <div class="callout review-pending"><strong>Preliminary scan: assistant review not completed</strong><p>Only automated checks are shown. The AI readiness, semantic model and DAX review requires a separate assistant-led step; this is not a completed review.</p></div>' : ''}
      ${m.error ? `<div class="callout error"><strong>Model not assessed</strong><p>${e(m.error)}</p></div>` : `<div class="model-stats" aria-label="Model summary">
        <button type="button" class="model-stat" data-model-stat="table" aria-expanded="false" aria-controls="model-${i}-tables"><strong>${e(m.counts?.tables ?? 0)}</strong><span>Tables</span></button>
        <button type="button" class="model-stat" data-model-stat="measure" aria-expanded="false" aria-controls="model-${i}-measures"><strong>${e(m.counts?.measures ?? 0)}</strong><span>Measures</span></button>
        <button type="button" class="model-stat stat-issues" data-model-stat="issues"><strong>${issues}</strong><span>Model review issues</span></button>
        <button type="button" class="model-stat stat-ai" data-model-stat="ai-review"><strong>${e(reviewCount(m))}</strong><span>AI review recommendations</span></button>
        <button type="button" class="model-stat stat-approval" data-model-stat="followups"><strong>${m.customerValidation?.length ?? 0}</strong><span>General follow-ups</span></button></div>
        ${['table', 'measure'].map(kind => {
          const items = (m.reviewEvidence ?? []).filter(item => item.kind === kind);
          const label = kind === 'table' ? 'Tables' : 'Measures';
          return `<section class="model-object-list" id="model-${i}-${kind === 'table' ? 'tables' : 'measures'}" data-object-list="${kind}" hidden><h3 tabindex="-1">${label}</h3>${items.length ? `<ul>${items.map(item => `<li>${e(item.name)}</li>`).join('')}</ul>` : `<p>No ${kind} details are available.</p>`}</section>`;
        }).join('')}`}
      <details class="coverage report-scope"><summary><strong>What we could and couldn't review for this model</strong><span class="scope-description">See what information was available for this model and what still needs checking.</span><span class="scope-hint"><span class="scope-expand">Click to expand</span><span class="scope-collapse">Click to collapse</span></span></summary><div class="detail-body"><p>This applies to the selected model's semantic model definition and AI schema checks and AI readiness review. The information available can differ between models.</p>
        <details class="coverage"><summary>Information we could read <span class="muted">${(m.coverage ?? []).length} sources</span></summary><div class="detail-body"><p>These are the sources we tried to read. Each entry explains what was available and what was missing.</p>${(m.coverage ?? []).map(c => `<div class="coverage-row"><strong>${e(c.source)}</strong>${badge(({ captured: 'Available', partial: 'Partly available', unavailable: 'Not available' })[c.status] ?? c.status)}<p>${e(c.detail)}</p></div>`).join('') || '<p>No information was collected for this model.</p>'}</div></details>
        ${m.notAssessed?.length ? `<details class="coverage"><summary>What we didn't check <span class="muted">${m.notAssessed.length} areas</span></summary><div class="detail-body"><p>This review does not cover the items below. No issues found elsewhere in the report does not mean these items passed.</p>${checklist(m.notAssessed)}</div></details>` : ''}
      </div></details>
      ${m.findings.length ? `<div class="subsection" data-summary-target="checks"><div class="subsection-head"><h3 tabindex="-1">Semantic model definition and AI schema checks</h3><span class="check-count">${m.findings.length} items reviewed</span></div><p class="section-note">Findings about your model's structure, descriptions and AI schema. Open a result to see the evidence and, where applicable, a suggested action. Each result applies only to the specific condition evaluated.</p>
        <div class="findings">${[...m.findings].sort((a, b) => Number(b.result === 'issue detected') - Number(a.result === 'issue detected')).map(f => `<details class="finding" id="${findingId(i, f.checkId)}" data-result="${e(f.result)}">
          <summary><span class="result-dot ${tone(f.result)}" aria-hidden="true"></span><span class="finding-title"><strong>${e(f.title)}</strong><span class="check-code">${e(f.checkId)} <span class="category">${e(f.category)}</span></span></span>${badge(f.result === 'not applicable' ? 'No items to assess' : f.result, tone(f.result))}<span class="chevron" aria-hidden="true"><img src="data:image/png;base64,${fabricLogo}" alt="" width="18" height="18"></span></summary>
          <div class="detail-body"><div class="detail-grid${f.result === 'issue detected' ? '' : ' single-result'}"><div><h4>${f.result === 'issue detected' && FINDING_EXPLANATIONS[f.checkId] ? 'What we found' : 'What we observed'}</h4><p>${e(f.result === 'issue detected' && FINDING_EXPLANATIONS[f.checkId] ? FINDING_EXPLANATIONS[f.checkId][0] : observationText(f))}</p>${f.objects.length ? `<ul class="objects">${f.objects.map(o => `<li><code>${e(o.name)}</code>${o.source && o.source !== f.evidenceSource ? `<small>${e(sourceLabel(o.source))}</small>` : ''}</li>`).join('')}</ul>` : ''}${f.result === 'issue detected' && FINDING_EXPLANATIONS[f.checkId] ? `<h4>Why it matters</h4><p>${e(FINDING_EXPLANATIONS[f.checkId][1])}</p>` : `<small>Where this was checked: ${e(sourceLabel(f.evidenceSource))}</small>`}${f.result === 'issue detected' ? '' : `<a class="learn-link" href="${e(f.source)}" rel="noreferrer">Microsoft Learn &#8599;</a>`}</div>
          ${f.result === 'issue detected' ? `<div><h4>Recommended action</h4><p>${e(f.recommendation)}</p><p class="muted">${e(f.severity)} priority &middot; ${e(f.remediationRoute)}</p><small>${e(f.basis)}</small><a class="learn-link" href="${e(f.source)}" rel="noreferrer">Microsoft Learn &#8599;</a></div>` : ''}</div>${f.result === 'issue detected' && FINDING_EXPLANATIONS[f.checkId] ? `<details class="coverage"><summary>Technical evidence</summary><div class="detail-body"><p>${e(f.evidence)}</p><small>Where this was checked: ${e(sourceLabel(f.evidenceSource))}</small></div></details>` : ''}</div>
        </details>`).join('')}</div></div>` : ''}
      ${m.guidanceCoverage?.length || m.captureStatus !== 'FAILED' ? `<div class="subsection" data-summary-target="ai-review"><div class="subsection-head"><h3 tabindex="-1">AI readiness review</h3></div><p class="section-note">Model design and AI preparation that could affect answers, why it matters, and what to do next. Based on captured metadata, not tested answers.${report.rubric?.modelingGuidance && report.rubric?.daxGuidance ? ' The review guidance covers AI readiness, semantic modeling and DAX; conclusions depend on the evidence available.' : ''}</p>
        ${m.guidanceCoverage?.length ? `<h4 class="review-areas-heading">Model review and recommendations</h4>
        <p class="section-note">Recommendations are grouped by their primary topic and counted once. Each category summarizes its review scope.</p>
        ${recommendationCards}
        ${reportMetadataCard}
        ${m.guidanceCoverage.filter(area => area.id === 'validation').map(area => {
          const review = m.contextualReview?.areas.find(r => r.areaId === area.id);
          return `<details class="coverage assessment-validation"><summary><strong>Assessment-wide limitations and validation</strong></summary><div class="detail-body"><p>${e(area.boundary)}</p>${review ? `<p>${e(review.detail)}</p>${(review.observations ?? []).map(o => `<p>${e(o.detail)}</p>`).join('')}` : '<p>Contextual review has not been performed. The checks above do not establish full coverage.</p>'}<a class="learn-link" href="${e(area.documentationUrl)}" rel="noreferrer">Microsoft Learn &#8599;</a></div></details>`;
        }).join('')}` : '<p>AI readiness review recommendations are not available in this report.</p>'}
        ${m.captureStatus !== 'FAILED' ? testPrompts : ''}
      </div>` : ''}
      ${m.customerValidation?.length || m.optionalDiagnostics?.length ? `<div class="subsection" data-summary-target="followups"><div class="subsection-head"><h3 tabindex="-1">Additional recommendations</h3>${badge(`${m.customerValidation?.length ?? 0} follow-ups${m.optionalDiagnostics?.length ? ` · ${m.optionalDiagnostics.length} suggested checks` : ''}`, 'neutral')}</div><p class="section-note">These are suggested actions, not additional problems found or checks already completed.</p>${checklist(m.customerValidation ?? [], true)}
        ${m.optionalDiagnostics?.length ? `<details class="coverage"><summary>Other checks to consider <span class="muted">${m.optionalDiagnostics.length} suggestions</span></summary><div class="detail-body"><p>These are suggested checks for your model team. They have not been run as part of this review.</p>${checklist(m.optionalDiagnostics)}</div></details>` : ''}
      </div>` : ''}
    </section>`;
  }).join('');
  const maps = report.models.map((m, i) => `<section class="model-structure panel" data-map-model="${i}"${i ? ' hidden' : ''}>
    <div class="subsection-head"><h3>Model structure and supporting details</h3></div><p class="section-note">Explore the selected model's tables and relationships. Select a table or line for its details and supporting evidence.</p>
    <button class="map-expand" type="button" aria-pressed="false">Expand model map</button>
    <a class="map-launch" target="_blank" rel="noopener noreferrer" href="?map=${i}">Open model map in new tab &#8599;</a>
    ${renderModelMap(m, i)}
    <details class="coverage supporting-details"><summary>Model details behind this review <span class="muted">${m.reviewEvidence?.length ?? 0} records</span></summary><div class="detail-body">${(m.reviewEvidence ?? []).map((item, index) => `<details class="coverage" id="model-${i}-evidence-${index}"><summary><code>${e(item.ref)}</code><span id="report-${i}-${e(item.ref)}"></span> ${e(item.kind)}: ${e(item.name)}</summary><div class="detail-body"><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${e(JSON.stringify(item.metadata, null, 2))}</pre><small>${e(item.source)}</small></div></details>`).join('') || '<p>No supporting model information was captured.</p>'}</div></details>
  </section>`).join('');
  // Model content is escaped HTML, never interpolated into executable JavaScript.
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'none'; font-src 'none'; base-uri 'none'; form-action 'none'">
<title>Semantic Model AI Readiness</title><style>
:root{font:15px/1.6 "Segoe UI",system-ui,sans-serif;color:#242424;background:#f3f7f5;--ink:#242424;--muted:#5c5c5c;--line:#c4d8cf;--teal:#0f6f6a;--mint:#8ee9c9;--mint-border:#20c997;--surface-soft:#e8f3ee;--accent-hover:#095953;--fabric-ink:#143b36;--amber:#8b4e04;--green:#107c55}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:20px}body{margin:0}a{color:var(--teal);text-underline-offset:3px}button,input,select{font:inherit}button,select{cursor:pointer}a,button,input,select,summary{outline-offset:4px}a:focus-visible,button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible{outline:3px solid #087cbd}
.topbar{background:#fff;border-bottom:1px solid var(--line);padding:16px max(24px,calc((100vw - 1200px)/2));display:flex;align-items:center;justify-content:space-between;gap:12px}.brand{display:flex;align-items:center;gap:11px;font-weight:650;letter-spacing:-.3px}.brand-mark{display:grid;place-items:center;width:30px;height:30px;border-radius:9px;background:var(--teal);color:white;font-weight:750}.top-meta{color:var(--muted);font-size:12px}.layout{max-width:1248px;margin:auto;padding:38px 24px 24px}.hero{display:flex;align-items:flex-start;justify-content:space-between;gap:24px;margin-bottom:26px}.eyebrow{font-size:11px;font-weight:750;letter-spacing:1.6px;color:var(--teal);margin:0 0 8px}h1{font-size:clamp(28px,4vw,40px);line-height:1.15;letter-spacing:-1.3px;color:var(--ink);margin:0 0 12px;font-weight:700}h2{font-size:22px;line-height:1.3;letter-spacing:-.5px;margin:0;color:var(--ink);overflow-wrap:anywhere}h3{font-size:17px;margin:0;color:var(--ink);letter-spacing:-.25px}h4{font-size:14px;margin:0 0 8px}p{margin:8px 0 12px}.hero-copy{max-width:780px}.hero-copy>p{color:var(--muted);max-width:660px}.button{border:1px solid #c8d6df;background:white;color:var(--ink);padding:9px 16px;border-radius:8px;font-size:13px;font-weight:650;white-space:nowrap;box-shadow:0 1px 2px #172b3a08}.button:hover{background:#f0f7f7}.context{display:flex;flex-wrap:wrap;gap:8px 18px;font-size:12px;color:var(--muted);overflow-wrap:anywhere}.context strong{color:var(--ink)}.summary-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-bottom:18px}.metric{border:1px solid var(--line);border-radius:12px;padding:20px;background:#fff;box-shadow:0 3px 12px #172b3a03}.metric-label{font-size:12px;font-weight:650;color:var(--muted)}.metric-value{font-size:36px;font-weight:700;line-height:1.25;letter-spacing:-1px;margin:10px 0 7px;color:var(--ink)}.metric-value em{font-size:17px;font-style:normal;color:var(--muted);font-weight:500;letter-spacing:0}.metric small{font-size:11px}.metric.attention{background:#fffaf0;border-color:#efdbb4}.metric.attention .metric-value{color:var(--amber)}.metric.approval{background:#f0f8f8;border-color:#cfe3e3}.muted,small{color:var(--muted)}small{font-size:12px;display:block;overflow-wrap:anywhere}.panel{background:white;border:1px solid var(--line);border-radius:14px;box-shadow:0 3px 15px #172b3a03;margin:22px 0;padding:24px}.section-head,.subsection-head{display:flex;align-items:center;justify-content:space-between;gap:16px}.section-note{color:var(--muted);font-size:13px;margin:6px 0 16px}.badge{display:inline-flex;align-items:center;border-radius:5px;font-size:11px;line-height:1.5;font-weight:650;padding:4px 8px;white-space:nowrap;width:fit-content}.neutral{background:#eef2f5;color:#516471}.amber{background:#fff0d6;color:#88500c}.green{background:#e8f4ed;color:#246246}.blue{background:#eaf3f9;color:#2e6284}.red{background:#fcecec;color:#9e3333}.callout{border:1px solid #cfe1e7;border-radius:9px;padding:12px 16px;background:#edf6f8;font-size:12px;color:#365665}.callout p{margin:4px 0 0}.error{background:#fff4f3;border-color:#efccca;color:#8f3535}.callout strong{font-weight:700}.priority-list{list-style:none;padding:0;margin:0}.priority-item{display:flex;gap:14px;align-items:flex-start;padding:15px 0;border-bottom:1px solid #edf1f4}.priority-item:last-child{border:0;padding-bottom:0}.priority-number{border:1px solid #efdfc4;background:#fffbf2;color:var(--amber);width:28px;height:28px;display:grid;place-items:center;border-radius:7px;flex-shrink:0;font-size:12px;font-weight:700}.priority-title{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.priority-title a{font-size:14px;font-weight:650;text-decoration:none;color:var(--ink)}.priority-title a:hover{text-decoration:underline;color:var(--teal)}.priority-item p{font-size:12px;color:var(--muted);margin:5px 0 0}.priority-model{font-size:11px;color:var(--muted)}.min-width{min-width:0}.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:12px;text-align:left}th{font-size:10px;letter-spacing:1px;text-transform:uppercase;color:var(--muted);font-weight:700;background:#f8fafb}td,th{padding:13px 12px;border-bottom:1px solid #e8eef2;vertical-align:top}td{overflow-wrap:anywhere}td:first-child{min-width:170px}td a{font-weight:650;text-decoration:none}.workspace{font-family:ui-monospace,monospace;font-size:10px;max-width:230px}.inventory-note{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:var(--muted);margin-top:14px}.toolbar{background:#fff;border:1px solid var(--line);border-radius:12px;padding:14px 18px;margin:30px 0 18px;display:flex;align-items:flex-end;gap:12px;flex-wrap:wrap}.toolbar label{font-size:11px;font-weight:650;color:var(--muted);display:grid;gap:5px}.search-label{flex:1;min-width:190px}input,select{border:1px solid #cbd7df;border-radius:7px;color:var(--ink);background:#fff;padding:9px 11px;font-size:12px;min-height:39px;width:100%}.toolbar select{max-width:260px}.matches{font-size:12px;color:var(--muted);padding:9px 0}.model-section{padding:26px}.source{font-size:12px;margin:5px 0 0;overflow-wrap:anywhere}.model-stats{display:flex;gap:12px 22px;flex-wrap:wrap;border-bottom:1px solid var(--line);padding:18px 0;font-size:12px;color:var(--muted)}.model-stats strong{color:var(--ink)}.subsection{padding-top:24px}.finding{border:1px solid var(--line);border-radius:9px;margin:8px 0;overflow:hidden}.finding>summary{display:flex;align-items:center;gap:12px;list-style:none;padding:14px;cursor:pointer}.finding>summary::-webkit-details-marker{display:none}.finding>summary:hover{background:#f7fafb}.finding[open]>summary{border-bottom:1px solid var(--line);background:#f8fafb}.result-dot{width:8px;height:8px;border-radius:50%;flex-shrink:0;background:#8798a5}.result-dot.amber{background:#c98720}.result-dot.green{background:#3b8c68}.finding-title{flex:1;min-width:0;line-height:1.5}.finding-title strong{display:block;font-size:13px;font-weight:600;overflow-wrap:anywhere}.check-code{font-size:10px;letter-spacing:.3px;color:var(--muted)}.category{margin-left:10px;color:#607382}.chevron{font-size:19px;color:var(--muted);width:14px}.finding[open] .chevron{transform:rotate(45deg)}.detail-body{padding:16px;font-size:13px;overflow-wrap:anywhere}.detail-body p{margin:0 0 10px}.detail-grid{display:grid;grid-template-columns:1fr 1fr;gap:30px}.detail-grid h4{font-size:10px;text-transform:uppercase;letter-spacing:1px;color:var(--teal)}.objects{padding-left:18px}.objects li{padding:4px 0}code{font-size:12px;background:#f0f4f6;padding:2px 4px;border-radius:3px;overflow-wrap:anywhere}.learn-link{display:inline-block;margin-top:8px;font-size:12px}.config-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}.config-card{border:1px solid var(--line);border-radius:9px;padding:16px;min-width:0}.config-card h4{margin:12px 0 8px}.config-card details{font-size:12px}.config-card summary{color:var(--teal);cursor:pointer}.config-card p{font-size:12px;overflow-wrap:anywhere}.coverage,.review-item{border-bottom:1px solid #e7edf1}.coverage>summary,.review-item>summary{padding:13px 0;cursor:pointer;font-size:13px}.coverage>summary .muted{float:right;font-size:11px}.coverage-row{border-bottom:1px solid #edf1f4;padding:8px 0}.coverage-row .badge{margin-left:8px}.coverage-row p{margin-top:8px}.review-item>summary{display:flex;align-items:center;gap:12px;justify-content:space-between;list-style:none}.review-item>summary:before{content:"+";font-size:16px;color:var(--teal);flex-shrink:0}.review-item>summary>span:first-child{flex:1}.review-item .detail-body{padding:0 0 14px 24px}.empty-filter{padding:14px;background:#f6f9fa;font-size:13px;color:var(--muted)}footer{display:flex;justify-content:space-between;gap:20px;flex-wrap:wrap;font-size:11px;color:var(--muted);padding:12px 0 24px}.skip-link{position:absolute;left:8px;top:-80px;background:white;padding:10px;z-index:5}.skip-link:focus{top:8px}[hidden]{display:none!important}
.hero-copy{flex:1;max-width:none;min-width:0}.hero-banner{background:linear-gradient(135deg,var(--teal) 0%,var(--mint-border) 55%,var(--mint) 100%);border-radius:6px;padding:20px;margin-bottom:16px}.hero-banner h1{font-size:clamp(26px,3.5vw,36px);margin:0;letter-spacing:-.7px;color:white;text-shadow:0 1px 3px var(--fabric-ink)}.hero-banner h1 span{display:inline-block;background:var(--teal);padding:2px 9px;border-radius:4px}.hero-copy>.eyebrow{color:var(--teal)}.hero>.button{margin-top:0;background:var(--teal);border-color:var(--teal);color:white}.hero>.button:hover{background:var(--accent-hover)}.topbar{background:#f8fcfa}.metric,.metric.attention,.metric.approval{background:white;border:1px solid var(--mint-border);border-left:4px solid var(--teal);border-radius:8px;box-shadow:0 0 2px #0000001f,0 1px 2px #00000024}.metric-label{background:var(--teal);color:white;padding:4px 8px;border-radius:4px;text-transform:uppercase;letter-spacing:.04em;font-size:11px;font-weight:600;text-shadow:0 1px 3px var(--fabric-ink)}.metric small{color:var(--teal)}.metric.attention .metric-value{color:var(--ink)}.panel{border-color:var(--line);box-shadow:0 0 2px #0000001f,0 1px 2px #00000024}.toolbar{border-color:var(--line)}.config-card{border-color:var(--line);border-top:3px solid var(--teal)}.blue{background:var(--surface-soft);color:var(--teal)}.green{background:var(--surface-soft);color:var(--green)}.neutral{background:var(--surface-soft);color:var(--muted)}.callout:not(.error){background:rgba(32,201,151,.10);border-color:var(--line);color:var(--fabric-ink)}th{background:var(--surface-soft);color:var(--ink)}.finding>summary:hover,.finding[open]>summary{background:#f8fcfa}.detail-grid h4,.config-card summary,.eyebrow{color:var(--teal)}input,select{border-color:var(--line)}.empty-filter{background:var(--surface-soft)}code{background:var(--surface-soft)}
.brand{min-width:0}.fabric-logo{display:block;width:40px;height:40px;object-fit:contain;flex-shrink:0}.hero-banner h1{min-width:0}.hero-banner h1 .title-lockup{display:inline-flex;align-items:center;gap:12px;flex-wrap:wrap;padding:8px 12px}.title-lockup b{font-weight:inherit}.readiness-logo{display:block;width:56px;height:56px;object-fit:contain;flex-shrink:0}.report-brand{min-width:0;line-height:1.35}.report-brand strong{display:block;font-size:14px}.report-brand small{font-size:10px;font-weight:400;letter-spacing:0}.topbar{gap:16px}.topbar .badge{white-space:normal;flex-shrink:0;max-width:100px}
.topbar{background:radial-gradient(ellipse at 85% 0%,#20c99730,transparent 65%),linear-gradient(110deg,#143b36,#0f6f6a);border-bottom:3px solid var(--mint-border);box-shadow:0 4px 18px #143b361a;padding-top:20px;padding-bottom:20px;color:white}.topbar .brand{gap:16px}.fabric-logo-wrap{display:grid;place-items:center;width:54px;height:54px;flex-shrink:0;border:1px solid #ffffff50;border-radius:14px;background:#ffffffed;box-shadow:0 3px 10px #00000014}.topbar .report-brand strong{font-size:clamp(16px,1.8vw,21px);font-weight:700;letter-spacing:-.4px}.topbar .report-brand small{color:#d7eee6;font-size:11px;margin-top:5px}.topbar .top-meta{color:#d7eee6;font-size:10px;font-weight:650;letter-spacing:1.6px;border-left:1px solid #ffffff40;padding-left:22px}.topbar .badge{color:#fff;background:#ffffff14;border:1px solid #ffffff50;border-radius:999px;max-width:none;padding:7px 12px;font-size:10px;letter-spacing:.2px;text-align:center}.topbar .badge:before{content:"";width:6px;height:6px;border-radius:50%;background:var(--mint);margin-right:7px;flex-shrink:0}
@media(max-width:900px){.summary-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.config-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.hero{gap:16px}.category{display:none}.top-meta{display:none}}
@media(max-width:560px){.topbar{flex-wrap:wrap;gap:12px}.topbar .brand{gap:12px}.fabric-logo-wrap{width:44px;height:44px}.fabric-logo-wrap .fabric-logo{width:34px;height:34px}.topbar .badge{margin-left:56px}}
@media(max-width:560px){.layout{padding:24px 14px}.topbar{padding:12px 14px}.top-meta{display:none}.hero{display:block}.hero .button{margin-top:12px}.metric{padding:15px}.metric-value{font-size:30px}.summary-grid{gap:10px}.panel,.model-section{padding:18px}.section-head{align-items:flex-start}.section-head> .badge{max-width:110px;white-space:normal}.detail-grid{grid-template-columns:1fr;gap:18px}.finding>summary{gap:8px;flex-wrap:wrap}.finding-title{flex-basis:calc(100% - 35px)}.finding>summary>.badge{margin-left:16px}.chevron{margin-left:auto}.review-item>summary{flex-wrap:wrap;gap:6px}.config-grid{grid-template-columns:1fr}.toolbar{padding:12px}.toolbar label{flex:1;min-width:130px}.toolbar .search-label{flex-basis:100%}.topbar .badge{font-size:10px}.coverage>summary .muted{float:none;margin-left:10px}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
@media print{body{background:#fff;font-size:11px}.layout{max-width:none;padding:0}.topbar{padding:0 0 10px}.toolbar,.button,.skip-link{display:none}.panel{box-shadow:none;padding:14px;margin:14px 0}.summary-grid{grid-template-columns:repeat(4,minmax(0,1fr))}.config-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.detail-grid{grid-template-columns:1fr 1fr}.hero{margin:16px 0}h1{font-size:28px}.finding,.config-card,.review-item{break-inside:avoid}.model-section{break-before:page}.scroll{overflow:visible}.finding-title .category{display:none}.badge{white-space:normal}.chevron{display:none}footer{padding-bottom:0}}
.hero{display:block;position:relative;background:white;border:1px solid var(--line);border-radius:20px;overflow:hidden;box-shadow:0 12px 32px #143b360c;padding:0 0 24px}.hero-copy>.eyebrow{padding:22px 28px 0;margin-bottom:14px;letter-spacing:2px}.hero-banner{position:relative;isolation:isolate;border-radius:0;padding:28px;margin-bottom:0;background:linear-gradient(135deg,var(--teal) 0%,var(--mint-border) 55%,var(--mint) 100%);overflow:hidden}.hero-banner:after{content:"";position:absolute;z-index:-1;width:340px;height:340px;border:1px solid #ffffff50;border-radius:50%;right:-65px;top:-150px;box-shadow:0 0 0 45px #ffffff0a,0 0 0 90px #ffffff0a;pointer-events:none}.hero-banner h1{font-size:clamp(28px,4vw,46px);line-height:1.13;letter-spacing:-1.3px}.hero-banner h1 .title-lockup{background:linear-gradient(120deg,#143b36ee,#0f6f6aee);border:1px solid #ffffff38;border-radius:12px;padding:18px 22px;gap:22px;box-shadow:0 8px 22px #143b3626}.hero-banner .readiness-logo{width:64px;height:64px;filter:drop-shadow(0 4px 6px #143b3630)}.hero-copy>.hero-tagline{font-size:18px;font-weight:650;letter-spacing:-.3px;color:var(--fabric-ink);max-width:none;margin:22px 28px 5px;padding-right:180px}.hero-copy>.hero-description{font-size:13px;max-width:none;color:var(--muted);margin:0 28px;padding-right:180px}.hero>.button{position:absolute;bottom:28px;right:28px;border-radius:9px;padding:11px 17px;box-shadow:0 3px 8px #143b3614}
.hero{background:radial-gradient(ellipse at 100% 0%,#20c99735,transparent 65%),#143b36;border-color:#0f6f6a;box-shadow:0 16px 40px #143b3626}.hero-copy>.eyebrow{color:var(--mint);font-size:10px;font-weight:750}.hero-banner{background:radial-gradient(ellipse at 95% 70%,#8ee9c94d,transparent 65%),linear-gradient(120deg,#143b36,#0f6f6a);padding:30px 28px 36px;border-top:1px solid #ffffff1a;border-bottom:1px solid #8ee9c94d}.hero-banner:after{width:420px;height:420px;right:-110px;top:-210px;border-color:#8ee9c980;box-shadow:0 0 0 40px #8ee9c915,0 0 0 80px #8ee9c90a}.hero-banner h1{font-size:clamp(32px,4.8vw,56px);letter-spacing:-1.6px;text-shadow:0 3px 12px #00000030}.hero-banner h1 .title-lockup{background:transparent;border:0;border-left:5px solid var(--mint);border-radius:0;padding:4px 0 4px 22px;gap:28px;box-shadow:none}.title-lockup b{color:#fff}.hero-banner .readiness-logo{width:80px;height:80px;filter:drop-shadow(0 6px 12px #00000040)}.hero-copy>.hero-tagline{color:var(--mint);font-size:20px;margin-top:24px}.hero-copy>.hero-description{color:#d7eee6;line-height:1.7}.hero>.button{background:var(--mint);color:var(--fabric-ink);border-color:var(--mint);box-shadow:0 4px 14px #00000020}.hero>.button:hover{background:#b4f3dc;border-color:#b4f3dc}
.hero-banner .readiness-logo{width:104px;height:104px}.hero-banner h1 .title-lockup{border-left:0;padding-left:0}
@media(max-width:700px){.hero-copy>.hero-tagline,.hero-copy>.hero-description{padding-right:0}.hero>.button{position:static;margin:18px 28px 0}.hero-banner h1 .title-lockup{gap:14px;padding:4px 0 4px 16px}.hero-banner .readiness-logo{width:72px;height:72px}}
@media(max-width:400px){.hero-banner{padding:20px 14px}.hero-banner h1{font-size:26px;letter-spacing:-.7px}.hero-banner h1 .title-lockup{gap:10px;padding:12px 10px}.hero-banner .readiness-logo{width:42px;height:42px}.hero-copy>.eyebrow{padding-left:20px;padding-right:20px}.hero-copy>.hero-tagline,.hero-copy>.hero-description{margin-left:20px;margin-right:20px}}
@media print{.hero{background:white;box-shadow:none;padding-bottom:14px}.hero-banner{background:white;padding:14px}.hero-banner:after{display:none}.hero-banner h1{font-size:28px;text-shadow:none}.title-lockup b,.hero-copy>.eyebrow,.hero-copy>.hero-tagline{color:var(--fabric-ink)}.hero-copy>.hero-description{color:var(--muted)}.hero-copy>.hero-tagline,.hero-copy>.hero-description{padding-right:0}.topbar{background:white;color:var(--ink);box-shadow:none}.topbar .report-brand small,.topbar .top-meta{color:var(--muted)}.topbar .badge{color:var(--ink);background:white;border-color:var(--line)}.fabric-logo-wrap{box-shadow:none;border-color:var(--line)}}
/* Keep titles primary and provenance secondary throughout the assessment. */
.model-heading{align-items:flex-start;padding:24px;border:1px solid #0f6f6a;border-radius:13px;background:linear-gradient(120deg,#0b514d,#0f6f6a);box-shadow:0 6px 18px #0f6f6a12}
.model-heading h2{font-size:24px;line-height:1.35;letter-spacing:-.6px}
.model-heading h2{color:#fff}
.model-heading .eyebrow{font-size:10px;letter-spacing:1.5px;margin-bottom:8px;color:#8ee9c9}
.model-heading .source{margin-top:9px;line-height:1.6;max-width:760px;color:#d4ede4}
.model-heading>.badge{margin-top:5px;border:1px solid #8ee9c9;padding:6px 10px;background:#e8f3ee;color:#09514d}
.model-heading>.badge.red{background:#fcecec;color:#9e3333;border-color:#efccca}
.model-heading>.badge.amber{background:#fff0d6;color:#88500c;border-color:#efdbb4}
.model-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;padding:16px 0 0;border:0}
.model-stat{display:flex;flex-direction:column;gap:6px;padding:17px 18px;border:1px solid #c4d8cf;border-radius:10px;background:#f5faf7;min-width:0}
.model-stat:first-child{padding-left:18px}.model-stat:last-child{border-right:1px solid #c4d8cf}
.model-stat strong{font-size:28px;font-weight:700;line-height:1.2;letter-spacing:-.6px;color:#0f6f6a}
.model-stat span{font-size:12px;color:var(--muted)}
.model-stat.stat-issues{background:#fff9ed;border-color:#ebd6ae}.model-stat.stat-issues strong{color:#88500c}
.summary-grid,.model-stats{grid-template-columns:repeat(5,minmax(0,1fr))}
.stat-ai strong,.metric.stat-ai .metric-value{font-size:20px;overflow-wrap:anywhere}
@media(max-width:900px){.summary-grid,.model-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media print{.summary-grid,.model-stats{grid-template-columns:repeat(5,minmax(0,1fr))}}
.model-stat.stat-approval{background:#e8f3ee}.model-stat.stat-approval strong{font-size:20px;line-height:1.65;color:var(--teal)}
.model-section .subsection-head,.model-structure .subsection-head{gap:12px;margin-bottom:8px;padding:15px 17px;border:1px solid #c4d8cf;border-radius:9px;background:linear-gradient(110deg,#e8f3ee,#f8fcfa);border-left:4px solid var(--teal)}
.model-section .subsection-head h3,.model-structure .subsection-head h3{color:#174b46;font-size:18px;letter-spacing:-.3px}
.check-count{font-size:11px;font-weight:600;white-space:nowrap;border:1px solid var(--line);border-radius:6px;background:#f3f7f5;padding:5px 9px;color:var(--teal)}
.model-section .section-note{line-height:1.6}
.finding{border-radius:9px;border-left:3px solid #c4d8cf;margin:8px 0;box-shadow:none}
.finding:has(>summary .result-dot.amber){border-left-color:#c98720}
.finding>summary{padding:14px 16px;background:#fff;gap:12px}
.finding>summary:hover{background:#f3f8f5}
.finding[open]{box-shadow:0 4px 16px #0f6f6a0c;border-color:#94bfb3;border-left-color:var(--teal)}
.finding[open]:has(>summary .result-dot.amber){border-left-color:#c98720}
.finding[open]>summary{background:#edf7f2;border-bottom-color:#c4d8cf}
.finding-title{line-height:1.4}
.finding-title strong{font-size:14px;font-weight:650;color:#174b46;margin:0 0 5px}
.finding .check-code{display:block;font-size:10px;font-weight:500;letter-spacing:.2px;color:#5c5c5c}
.finding .category{font-size:11px;font-weight:400;letter-spacing:0;margin-left:10px;color:#5c5c5c}
.finding .result-dot{width:6px;height:6px;box-shadow:none}
.finding>summary>.badge{font-size:10px;letter-spacing:0;padding:4px 8px}
.finding .chevron{display:grid;place-items:center;width:29px;height:29px;flex-shrink:0;border:1px solid #c4d8cf;border-radius:50%;background:#fff;transform:none;box-shadow:0 2px 6px #0f6f6a0a}
.finding .chevron img{display:block;width:18px;height:18px;object-fit:contain}
.finding[open] .chevron{transform:none;border-color:var(--teal);background:#e8f3ee}
.finding>.detail-body{padding:20px}
.finding .detail-grid{gap:20px;align-items:start}
.finding .detail-grid>div{min-width:0}
.finding .detail-grid.single-result{grid-template-columns:1fr}
.finding .detail-grid>div:nth-child(2){padding:18px;border:1px solid #b9d8cd;border-top:3px solid var(--teal);border-radius:11px;background:linear-gradient(145deg,#e8f3ee,#f8fcfa)}
.finding .detail-grid h4{font-size:11px;font-weight:750;letter-spacing:1.2px;margin-bottom:12px}
.finding .objects{list-style:none;padding:0;display:flex;flex-wrap:wrap;gap:7px;margin:14px 0}
.finding .objects li{padding:0;max-width:100%}
.finding .objects code{display:inline-block;border:1px solid #baded0;border-radius:7px;background:#e8f3ee;padding:6px 9px;color:#174b46;font-weight:650}
.finding .learn-link{padding:8px 12px;border:1px solid var(--teal);border-radius:7px;background:var(--teal);color:white;text-decoration:none;font-weight:650}
.finding .learn-link:hover{background:#09514d}
.finding .learn-link:focus-visible,.finding>summary:focus-visible{outline:3px solid #20c997;outline-offset:3px}
@media(max-width:560px){.model-heading h2{font-size:21px}.model-heading>.badge{max-width:none;white-space:nowrap}.model-heading{flex-direction:column;gap:12px;padding:20px}.model-stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.model-stat,.model-stat:first-child{padding:15px}.model-section .subsection-head{padding:12px}.finding>summary{padding:13px;gap:8px}.finding-title{flex-basis:calc(100% - 25px)}.finding>summary>.badge{margin-left:14px}.finding .category{display:block;margin:3px 0 0}.finding>.detail-body{padding:15px}.finding .detail-grid{gap:16px}.finding .detail-grid>div:nth-child(2){padding:15px}}
@media print{.model-stats{grid-template-columns:repeat(5,minmax(0,1fr))}.model-stat,.model-stat:first-child{padding:12px;background:white}.model-heading{flex-direction:row;background:white;box-shadow:none;border-color:var(--line)}.model-heading h2,.model-heading .eyebrow{color:var(--teal)}.model-heading .source{color:var(--muted)}.model-section .subsection-head{background:white}.finding,.finding[open]{box-shadow:none}.finding>summary,.finding[open]>summary,.finding .detail-grid>div:nth-child(2){background:white}.finding .learn-link{background:white;color:var(--teal)}.finding .chevron{display:none}}
.model-picker select{max-width:none}.model-picker{margin-top:0}.metric-value#capture-value{font-size:24px}
.report-scope{margin:22px 0 0;border:1px solid #94bfb3;border-left:4px solid var(--teal);border-radius:9px;background:#edf7f2;overflow:hidden}.report-scope>summary{padding:18px 20px;list-style:none;color:var(--ink)}.report-scope>summary::-webkit-details-marker{display:none}.report-scope>summary strong{display:block;font-size:17px;color:var(--teal)}.scope-description{display:block;margin:5px 0 10px;color:var(--muted);font-size:13px}.scope-hint{display:inline-block;border:1px solid var(--teal);border-radius:6px;padding:4px 10px;background:white;color:var(--teal);font-size:12px;font-weight:650}.scope-collapse,.report-scope[open] .scope-expand{display:none}.report-scope[open] .scope-collapse{display:inline}.report-scope>summary:hover{background:#e2f1e9}.report-scope>summary:focus-visible{outline:3px solid var(--teal);outline-offset:-4px}.report-scope>.detail-body{border-top:1px solid var(--line);background:white;padding:18px 20px}@media print{.scope-hint{display:none}}
.report-tabs{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:22px;border-bottom:1px solid var(--line);padding-bottom:12px}.report-tabs button{border:1px solid var(--line);border-radius:8px;background:white;color:var(--teal);padding:10px 16px;font-weight:650}.report-tabs button[aria-selected="true"]{background:var(--teal);border-color:var(--teal);color:white}.report-guide{max-width:900px}.report-guide h3{margin-top:24px}.report-guide dt{font-weight:650;margin-top:14px}.report-guide dd{margin:4px 0 16px;color:var(--muted)}
.business-question{border:1px solid var(--line);border-left:3px solid #c4d8cf;border-radius:9px;margin:8px 0;overflow:hidden}.business-question:has(>summary>.amber){border-left-color:#c98720}.business-question>summary{display:flex;align-items:center;gap:12px;list-style:none;padding:14px 16px}.business-question>summary::-webkit-details-marker{display:none}.business-question>summary:hover{background:#f3f8f5}.business-question[open]{border-color:#94bfb3;box-shadow:0 4px 16px #0f6f6a0c}.business-question[open]>summary{background:#edf7f2;border-bottom:1px solid var(--line)}.question-title{flex:1;min-width:0;font-size:14px;font-weight:650;line-height:1.4;color:#174b46}.business-question>summary>.badge{font-size:10px;white-space:normal;max-width:35%;flex-shrink:0}.question-chevron{display:grid;place-items:center;width:29px;height:29px;flex-shrink:0;border:1px solid var(--line);border-radius:50%;background:white;color:var(--teal);font-size:18px}.business-question[open] .question-chevron{font-size:0;background:#e8f3ee;border-color:var(--teal)}.business-question[open] .question-chevron:after{content:"-";font-size:18px}.business-question>.detail-body{padding:20px}.question-grid{gap:20px;align-items:start}.question-grid>div{min-width:0}.question-grid p{margin-bottom:14px}.question-action{padding:18px;border:1px solid #b9d8cd;border-top:3px solid var(--teal);border-radius:11px;background:linear-gradient(145deg,#e8f3ee,#f8fcfa)}.technical-evidence,.question-validation{margin-top:8px}.review-areas-heading{margin-top:26px}
.question-chevron img{display:block;width:18px;height:18px;object-fit:contain}.business-question[open] .question-chevron:after{content:none}
@media(max-width:560px){.business-question>summary{flex-wrap:wrap;padding:13px;gap:8px}.question-title{flex-basis:calc(100% - 25px)}.business-question>summary>.badge{margin-left:16px;max-width:calc(100% - 65px)}.question-chevron{margin-left:auto}.business-question>.detail-body{padding:15px}.question-grid{grid-template-columns:1fr}}
@media print{.business-question{break-inside:avoid;box-shadow:none}.business-question[open]>summary,.question-action{background:white}.question-chevron{display:none}}
@media print{.report-tabs,#guide-panel{display:none!important}#assessment-panel{display:block!important}}
@media print{.model-picker{display:none!important}}
.metric.summary-card{display:flex;flex-direction:column;align-items:stretch;justify-content:flex-start;text-align:left;font:inherit;min-width:0}.summary-card .metric-label,.summary-card .metric-value{display:block}.summary-card:not(:disabled):hover{background:#f1faf6;border-color:var(--teal)}.summary-card:disabled{cursor:default}
.model-stat{text-align:left;font:inherit}.model-stat:not(:disabled):hover,.model-stat[aria-expanded="true"]{border-color:var(--teal)}.model-stat:disabled{cursor:default}.model-object-list{margin-top:12px;padding:16px 18px;border:1px solid var(--line);border-radius:10px;background:#f8fcfa}.model-object-list ul{margin:8px 0 0;padding-left:20px}.model-object-list li{padding:3px 0;overflow-wrap:anywhere}
.evidence-link{color:var(--teal);text-decoration:underline;text-underline-offset:3px}.evidence-link:focus-visible{outline:3px solid var(--teal);outline-offset:3px;border-radius:3px}
.review-pending{margin-top:16px;border-left:4px solid var(--teal)}
${modelMapStyles}
</style></head><body>
<a href="#main" class="skip-link">Skip to assessment</a>
<div class="topbar"><div class="brand"><span class="fabric-logo-wrap"><img class="fabric-logo" src="data:image/png;base64,${fabricLogo}" alt="Microsoft Fabric" width="40" height="40"></span><div class="report-brand"><strong>Semantic Model AI Readiness</strong><small>For Microsoft Fabric &middot; Independent accelerator</small></div></div><span class="top-meta">SEMANTIC MODEL ASSESSMENT</span>${badge('Confidential metadata')}</div>
<main class="layout" id="main">
<header class="hero"><div class="hero-copy"><p class="eyebrow">SEMANTIC MODEL ASSESSMENT</p><div class="hero-banner"><h1><span class="title-lockup"><img class="readiness-logo" src="data:image/png;base64,${readinessLogo}" alt="" width="104" height="104"><b>Semantic Model<br>AI Readiness</b></span></h1></div><p class="hero-tagline">Stronger model context. More confident AI conversations.</p>
</div><button class="button" id="print" type="button">Print / save PDF</button></header>
<div class="report-tabs" role="tablist" aria-label="Report views"><button id="assessment-tab" role="tab" type="button" aria-selected="true" aria-controls="assessment-panel">Assessment</button><button id="guide-tab" role="tab" type="button" aria-selected="false" aria-controls="guide-panel" tabindex="-1">How to read this report</button></div>
<div id="assessment-panel" role="tabpanel" aria-labelledby="assessment-tab" tabindex="0">
<div class="toolbar model-picker"><label class="search-label" for="workspace">Workspace<select id="workspace"${!report.models.length ? ' disabled' : ''}><option value="">All workspaces</option>${workspaceIds.map((id, i) => `<option value="${i}">${e(workspaceLabel(id))}</option>`).join('')}</select></label><label class="search-label" for="model">Semantic model<select id="model"${!report.models.length ? ' disabled' : ''}>${report.models.map((m, i) => `<option value="${i}" data-workspace="${workspaceIndex(m)}">${e(m.name)}${m.workspaceId ? ` &mdash; ${e(workspaceLabel(m.workspaceId))}` : ''}</option>`).join('')}</select></label><span class="matches" id="model-count" aria-live="polite">${report.models.length} models available &middot; showing one model at a time</span></div>
${(report.workspaces ?? []).filter(w => w.nameError).map(w => `<p class="callout">Workspace name unavailable for ${e(w.id)}; showing the workspace ID instead. ${e(w.nameError)}</p>`).join('')}
<div class="summary-grid" aria-label="Assessment overview">
<button type="button" class="metric summary-card" data-summary="capture"><span class="metric-label">Selected model capture</span><span class="metric-value" id="capture-value">${e(firstModel?.captureStatus ?? 'None')}</span><small id="capture-note">Capture status, not a readiness verdict</small></button>
<button type="button" class="metric attention summary-card" data-summary="issues"><span class="metric-label">Model review issues</span><span class="metric-value" id="issue-value">${firstCount('issue detected')}</span><small>From semantic model definition and AI schema checks, not release blockers</small></button>
<button type="button" class="metric stat-ai summary-card" data-summary="ai-review"><span class="metric-label">AI review recommendations</span><span class="metric-value" id="ai-recommendation-value">${e(reviewCount(firstModel))}</span><small>From available review areas; not a verdict</small></button>
<button type="button" class="metric summary-card" data-summary="clear"><span class="metric-label">No issue detected</span><span class="metric-value" id="clear-value">${firstCount('no issue detected')}</span><small id="checks-note">${firstModel?.findings.length ?? 0} checks executed &middot; ${firstCount('not applicable')} with no items to assess</small></button>
<button type="button" class="metric approval summary-card" data-summary="followups"><span class="metric-label">General follow-ups</span><span class="metric-value" id="followup-value">${firstModel?.customerValidation?.length ?? 0}</span><small>Additional recommendations for the selected model, not detected issues</small></button></div>
${report.errors.length || failed || partial ? `<section class="panel"><div class="section-head"><h2>Collection needs attention</h2>${badge(`${failed} failed / ${partial} partial`, 'amber')}</div><p class="section-note">Incomplete scope is not a readiness verdict.</p>${report.errors.length ? `<ul>${report.errors.map(x => `<li>${e(x.scope)}${x.modelId ? ` / model ${e(x.modelId)}` : ''}: ${e(x.detail)}</li>`).join('')}</ul>` : '<p class="muted">Review the affected model captures below.</p>'}</section>` : ''}
${maps}
<section class="panel" id="issues"><div class="section-head"><h2>Observed issues</h2><span class="badge" id="issues-count">${firstCount('issue detected')} detected</span></div><p class="section-note">Showing up to eight issues found by predefined checks for the selected model, ordered by priority. Open a finding for the evidence and recommended action.</p>
<ol class="priority-list">${report.models.flatMap((m, i) => priority.filter(f => f.index === i).slice(0, 8).map((f, index) => `<li class="priority-item" data-priority-model="${i}"${i ? ' hidden' : ''}><span class="priority-number" aria-hidden="true">${index + 1}</span><div class="min-width"><div class="priority-title"><a class="finding-link" href="#${findingId(f.index, f.checkId)}">${e(f.title)}</a>${badge(f.severity, f.severity === 'High' ? 'amber' : 'neutral')}</div><div class="priority-model">${e(f.modelName)} &middot; ${e(f.checkId)}</div><p>${e(f.recommendation)}</p></div></li>`)).join('')}</ol>
<p class="muted" id="no-issues"${firstCount('issue detected') ? ' hidden' : ''}>${firstModel?.findings.length ? 'No issues detected by executed checks. Review the model-specific review and additional recommendations.' : 'No checks executed. Review the collection scope and errors; an empty report is not a pass.'}</p></section>
${!report.models.length ? '<p class="muted">No models assessed. Review the approved scope and collection errors.</p>' : ''}
${sections}
</div>
<section class="panel report-guide" id="guide-panel" role="tabpanel" aria-labelledby="guide-tab" tabindex="0" hidden>
<h2>How to read this report</h2>
<p>This report helps you understand what could prevent a semantic model from supporting reliable AI answers, what to change, and what still needs testing.</p>
<p><strong>One assessment, two kinds of review.</strong> Predefined checks find specific metadata conditions, such as missing descriptions. The AI review examines business meaning and whether the model appears to support the intended questions. Use both sets of findings together.</p>
<h3>What each section does</h3>
<dl>
<dt>Workspace selector</dt><dd>Defaults to all workspaces. Choose a workspace to narrow the semantic model selector; models without a workspace ID appear under Unknown workspace. Workspace IDs are shown when names are unavailable.</dd>
<dt>Semantic model selector</dt><dd>Chooses the model shown throughout the assessment. A run can contain multiple models; you view one at a time.</dd>
<dt>Summary cards and model counts</dt><dd>Show capture status, model review issues, AI review recommendations, general follow-ups, and the number of tables and measures. Select a card to show the tables or measures, or jump to the corresponding review details for the selected model. Model review issues are findings from the predefined semantic model definition and AI schema checks. AI review recommendations count suggested changes from available review areas, separately from model review issues and general follow-ups. Some areas may be unavailable or need owner validation. Capture complete means metadata was collected, not that the model is AI-ready.</dd>
<dt>Suggested test prompts</dt><dd>Expand this section for model-specific starting points to adapt and run in the intended AI experience. Confirm the expected results against trusted data. They are not executed tests, verified answers, or detected issues.</dd>
<dt>Model structure and supporting details</dt><dd>An interactive relationship map follows the selected model. Expand model map enlarges it on this page; close it with the button or Escape. Open model map in new tab leaves this assessment open. Neither opens the model in Fabric. If Fabric returns a usable saved diagram with positions for every table, the map follows those positions. Otherwise, the report arranges tables automatically, which may look different from Fabric. The report redraws the cards and lines in either case. A table's position does not confirm its role. Review badges and amber relationship lines link directly named checks or cited recommendations; unmarked items are not a pass. Select a table or line to see its details and highlight immediate connections; select it again or use Back to restore the full map. Use the buttons to zoom or fit, and drag the background to pan. Solid lines are active relationships; dashed lines are inactive. Arrows show known filter directions and 1 / * shows configured cardinality. Structural observations are not new scored findings. Model details behind this review retains the saved metadata and evidence references, not business data or query results. The diagram does not verify keys, data quality, security or answer correctness.</dd>
<dt>Observed issues</dt><dd>Highlights up to eight issues found by predefined checks, ordered by priority. Select one to open its evidence and recommended action. This is not a combined list of every recommendation.</dd>
<dt>Semantic model definition and AI schema checks</dt><dd>Findings from predefined rules about your model's structure, descriptions and AI schema, such as a missing measure description or different declared data types at relationship endpoints. Suggested actions appear only for detected issues. A rule can identify that a description is missing; it cannot establish that an existing description explains the business calculation correctly. The item count includes results with no issue detected and checks with no items to assess; it is not a count of problems.</dd>
<dt>AI readiness review</dt><dd>The assistant reviews captured metadata and supplied business context for meaning, calculations, naming, descriptions, and AI configuration. Model recommendations are grouped under AI readiness, Semantic model, or DAX and calculations, with expandable supporting evidence. Report context presents the separately scoped review of linked report metadata, when available. Each category summarizes its review scope; shared topics can appear in more than one category. Assessment-wide validation appears separately. Detailed observations and their evidence are retained in assessment.json. Older recommendations without a category appear separately rather than being guessed.</dd>
<dt>What we could and couldn't review for this model</dt><dd>A collapsed panel below the model summary applies to the selected model's semantic model definition and AI schema checks and AI readiness review, not every model in the report. Information we could read shows which sources were available or missing for that model. What we didn't check lists items outside its assessment. Missing information does not mean a feature is missing from the model.</dd>
<dt>Additional recommendations</dt><dd>General follow-ups such as confirming ownership, checking the environment, and testing AI answers against trusted results. Other checks to consider suggests separate work for your model team. These are not problems detected in this model, and the suggested checks have not been run.</dd>
</dl>
<h3>What the status labels mean</h3>
<dl>
<dt>Issue detected / no issue detected</dt><dd>An automated check did or did not find its specific condition. Neither label is a verdict on the whole model. No issue detected does not prove that the calculation or AI answer is correct.</dd>
<dt>No items to assess</dt><dd>An individual automated check had no eligible objects or comparable metadata to assess. Read its explanation for the reason; this is not a verdict that the model or the deeper review is irrelevant.</dd>
<dt>Reviewed / needs owner validation / evidence unavailable / not reviewed</dt><dd>These describe individual topics in the review scope. Reviewed means available evidence was examined, not that correctness was proven. Needs owner validation means confirmation or testing beyond this metadata review is needed. Evidence unavailable means the evidence needed was not captured or accessible. Not reviewed means the deeper review has not been completed for that topic.</dd>
</dl>
<h3>How the controls work</h3>
<p>All model review results are listed for the selected model, with detected issues first.</p>
<p>Expand a check or recommendation to see its supporting details. Select an evidence ID to open its captured metadata beneath the model diagram. Review scope summarizes individual topics, not a pass or fail for the whole category.</p>
<p>Switching between these tabs keeps your selected model and expanded rows. Print / save PDF includes the assessment for the selected model, with its evidence expanded, even when this guide is open.</p>
<h3>What this report does not establish</h3>
<p>The assessment recommends changes but does not apply them, execute business questions, verify effective user security, or award certification. It can inform a future certification process, but defined criteria, additional evidence, and an approval decision would still be needed.</p>
</section>
<footer><span>Confidential &middot; Self-contained report &middot; No network requests</span><span>Collected ${e(report.collectedAt)} &middot; ${e(report.mode)} &middot; Engine ${e(report.engineVersion)} &middot; Schema ${e(report.schemaVersion)}</span></footer>
</main>
<script>
const model=document.getElementById('model');
const workspace=document.getElementById('workspace');
const modelOptions=[...model.options];
function filterModels(){const selected=model.value;const options=modelOptions.filter(option=>!workspace.value||option.dataset.workspace===workspace.value);model.replaceChildren(...options);if(options.some(option=>option.value===selected))model.value=selected;else if(options.length)model.value=options[0].value;model.disabled=!options.length;document.getElementById('model-count').textContent=options.length+' models available · showing one model at a time';}
const tabs=[...document.querySelectorAll('[role="tab"]')];
function selectTab(tab){tabs.forEach(item=>{const selected=item===tab;item.setAttribute('aria-selected',String(selected));item.tabIndex=selected?0:-1;document.getElementById(item.getAttribute('aria-controls')).hidden=!selected;});}
tabs.forEach((tab,index)=>{tab.addEventListener('click',()=>selectTab(tab));tab.addEventListener('keydown',event=>{let next;if(event.key==='ArrowRight')next=(index+1)%tabs.length;else if(event.key==='ArrowLeft')next=(index+tabs.length-1)%tabs.length;else if(event.key==='Home')next=0;else if(event.key==='End')next=tabs.length-1;else return;event.preventDefault();selectTab(tabs[next]);tabs[next].focus();});});
function selectModel(){document.querySelectorAll('.model-section').forEach(section=>section.hidden=section.dataset.model!==model.value);document.querySelectorAll('[data-map-model]').forEach(map=>map.hidden=map.dataset.mapModel!==model.value);const section=document.querySelector('.model-section:not([hidden])');const findings=section?[...section.querySelectorAll('.finding')]:[];const count=value=>findings.filter(f=>f.dataset.result===value).length;document.getElementById('capture-value').textContent=section?.dataset.capture||'None';document.getElementById('issue-value').textContent=count('issue detected');document.getElementById('ai-recommendation-value').textContent=section?.dataset.aiRecommendations||'Not reviewed';document.getElementById('clear-value').textContent=count('no issue detected');document.getElementById('checks-note').textContent=findings.length+' checks executed · '+count('not applicable')+' with no items to assess';document.getElementById('followup-value').textContent=section?.dataset.followups||'0';const issues=document.getElementById('issues-count');issues.textContent=count('issue detected')+' detected';issues.className='badge '+(count('issue detected')?'amber':'neutral');const empty=document.getElementById('no-issues');empty.hidden=count('issue detected')>0;empty.textContent=findings.length?'No issues detected by executed checks. Review the model-specific review and additional recommendations.':'No checks executed. Review the collection scope and errors; an empty report is not a pass.';document.querySelectorAll('[data-priority-model]').forEach(item=>item.hidden=item.dataset.priorityModel!==model.value);}
const summaryCards=[...document.querySelectorAll('.summary-card')];
function summaryTarget(kind,section){if(!section)return null;if(kind==='capture')return section.querySelector('.report-scope > summary');if(kind==='issues'||kind==='clear'){const result=kind==='issues'?'issue detected':'no issue detected';return section.querySelector('.finding[data-result="'+result+'"] > summary')||section.querySelector('[data-summary-target="checks"] h3');}return section.querySelector('[data-summary-target="'+kind+'"] h3');}
function updateSummaryCards(){const section=document.querySelector('.model-section:not([hidden])');summaryCards.forEach(card=>card.disabled=!summaryTarget(card.dataset.summary,section));}
summaryCards.forEach(card=>card.addEventListener('click',()=>{const section=document.querySelector('.model-section:not([hidden])');const target=summaryTarget(card.dataset.summary,section);if(!target)return;if(card.dataset.summary==='capture')target.parentElement.open=true;target.focus({preventScroll:true});target.scrollIntoView({block:'start'});}));
document.querySelectorAll('.model-stat').forEach(card=>{const section=card.closest('.model-section');const kind=card.dataset.modelStat;if(kind!=='table'&&kind!=='measure')card.disabled=!summaryTarget(kind,section);card.addEventListener('click',()=>{if(kind==='table'||kind==='measure'){const list=section.querySelector('[data-object-list="'+kind+'"]');const show=list.hidden;section.querySelectorAll('[data-object-list]').forEach(item=>item.hidden=true);section.querySelectorAll('.model-stat[aria-expanded]').forEach(item=>item.setAttribute('aria-expanded','false'));if(show){list.hidden=false;card.setAttribute('aria-expanded','true');const heading=list.querySelector('h3');heading.focus({preventScroll:true});heading.scrollIntoView({block:'start'});}return;}const target=summaryTarget(kind,section);if(target){target.focus({preventScroll:true});target.scrollIntoView({block:'start'});}});});
model.addEventListener('change',()=>{history.replaceState(null,'',location.pathname+location.search);selectModel();updateSummaryCards();});
workspace.addEventListener('change',()=>{history.replaceState(null,'',location.pathname+location.search);filterModels();selectModel();updateSummaryCards();});
function revealTarget(){const target=document.getElementById(location.hash.slice(1));if(!target)return;const section=target.closest('.model-section');const map=target.closest('.model-structure');if(!section&&!map)return;selectTab(document.getElementById('assessment-tab'));const targetModel=section?section.dataset.model:map.dataset.mapModel;const option=modelOptions.find(item=>item.value===targetModel);if(option&&workspace.value&&option.dataset.workspace!==workspace.value){workspace.value='';filterModels();}model.value=targetModel;selectModel();updateSummaryCards();for(let parent=target.parentElement;parent;parent=parent.parentElement)if(parent.matches('details'))parent.open=true;if(target.matches('details'))target.open=true;if(map){const summary=target.querySelector('summary');if(summary)summary.focus({preventScroll:true});}target.scrollIntoView();}
document.querySelectorAll('a[href^="#finding-"],a[href^="#model-"],a[href^="#recommendation-"]').forEach(link=>link.addEventListener('click',()=>setTimeout(revealTarget,0)));
window.addEventListener('hashchange',revealTarget);
let printState=null;
function preparePrint(){if(printState)return;const section=document.querySelector('.model-section:not([hidden])');const map=document.querySelector('.model-structure:not([hidden])');printState={details:[...(section?.querySelectorAll('details')??[]),...(map?.querySelectorAll('details')??[])].map(el=>[el,el.open])};printState.details.forEach(([el])=>el.open=true);}
function restorePrint(){if(!printState)return;printState.details.forEach(([el,open])=>el.open=open);printState=null;}
window.addEventListener('beforeprint',preparePrint);window.addEventListener('afterprint',restorePrint);
document.getElementById('print').addEventListener('click',()=>{preparePrint();window.print();});
selectModel();updateSummaryCards();revealTarget();
(${initializeModelMaps.toString()})();
</script></body></html>`;
}

export async function writeOutputs(folder, files) {
  const output = path.resolve(folder);
  // A new directory makes accidental overwrite impossible and avoids mixing customer runs.
  await mkdir(path.dirname(output), { recursive: true });
  await mkdir(output);
  try {
    for (const [name, content] of Object.entries(files)) {
      await writeFile(path.join(output, name), content, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    }
  } catch (error) {
    // Remove only this invocation's named outputs, never a caller's existing directory.
    for (const name of Object.keys(files)) await rm(path.join(output, name), { force: true });
    await rmdir(output);
    throw error;
  }
  return output;
}

export function makeRunId() { return randomBytes(6).toString('hex'); }
