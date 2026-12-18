import { AREAS, RUBRIC, REVIEW_TOPICS, REVIEW_CONTRACT_VERSION, RECOMMENDATION_CATEGORIES } from './guidance.mjs';
import { readQuestions } from './questions.mjs';

const STATUSES = new Set(['reviewed with recommendations', 'reviewed without recommendations', 'requires owner validation', 'unavailable']);
const text = (value, label) => {
  if (typeof value !== 'string' || !value.trim() || value.length > 20000) {
    throw new Error(`${label} must be nonempty text no longer than 20000 characters.`);
  }
  return value;
};
const learnUrl = value => {
  text(value, 'Documentation URL');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.hostname !== 'learn.microsoft.com' || url.username || url.password || url.port || url.pathname === '/') {
    throw new Error('Recommendations require a direct HTTPS Microsoft Learn article URL.');
  }
  return url.href;
};

export function verifyAttachedReview(report) {
  if (!report || !Array.isArray(report.models)) throw new Error('Review verification requires a valid assessment.json.');
  const captured = report.models.filter(model => model.captureStatus !== 'FAILED');
  const failed = report.models.length - captured.length;
  if (!captured.length) return { complete: false, captured: 0, failed, reason: 'No models were captured for assistant review.' };
  const missing = captured.filter(model => !model.contextualReview).length;
  if (missing || typeof report.contextualReviewAttachedAt !== 'string' || !report.contextualReviewAttachedAt.trim()) {
    return { complete: false, captured: captured.length, failed, reason: `Assistant review is not attached for ${missing || 'one or more'} captured models, or its attachment record is missing.` };
  }
  const reviewer = captured[0].contextualReview.reviewer;
  if (captured.some(model => model.contextualReview.reviewer !== reviewer)) {
    throw new Error('Attached model reviews must have the same reviewer.');
  }
  attachReview(report, {
    runId: report.runId, reviewer,
    models: captured.map(model => ({
      ...model.contextualReview, id: model.id, workspaceId: model.workspaceId,
    })),
  });
  return { complete: true, captured: captured.length, failed };
}

export function attachReview(report, draft) {
  if (report.schemaVersion !== '4.0' || report.mode !== 'scan' || !report.runId
    || ![2, REVIEW_CONTRACT_VERSION].includes(report.reviewContractVersion)
    || report.rubric?.revision !== RUBRIC.revision || !Array.isArray(report.models)) {
    throw new Error('Review requires an assessment.json from the current live scanner and supported source guidance revision.');
  }
  if (draft.runId !== report.runId || !Array.isArray(draft.models)) throw new Error('Review runId must match the captured assessment.');
  const reviewer = text(draft.reviewer, 'Reviewer');
  const runQuestions = report.context?.questions?.length ? readQuestions(JSON.stringify(report.context.questions)) : [];
  const models = report.models.filter(m => m.captureStatus !== 'FAILED');
  if (draft.models.length !== models.length) throw new Error('Review must cover every successfully parsed model exactly once.');
  const used = new Set();
  const reviewed = new Map();
  for (const entry of draft.models) {
    const model = models.find(m => m.id === entry.id && m.workspaceId === entry.workspaceId);
    const key = `${entry.workspaceId}/${entry.id}`;
    if (!model || used.has(key)) throw new Error('Unknown or duplicate reviewed model identity.');
    const questions = model.businessQuestions === undefined ? runQuestions
      : readQuestions(JSON.stringify(model.businessQuestions));
    used.add(key);
    if (!Array.isArray(model.reviewEvidence) || !Array.isArray(entry.areas) || entry.areas.length !== AREAS.length) {
      throw new Error('Each model review must cover all eight guidance areas with captured evidence available.');
    }
    const refs = new Set(['context', ...model.reviewEvidence.map(e => e.ref)]);
    const evidenceRefs = (value, label, required = false) => {
      if (!Array.isArray(value) || (required && !value.length) || value.some(ref => !refs.has(ref))) {
        throw new Error(`${label} must cite captured evidence refs or user-provided context.`);
      }
      return [...new Set(value)];
    };
    const seen = new Set();
    const areas = entry.areas.map(area => {
      if (!AREAS.some(a => a.id === area.areaId) || seen.has(area.areaId) || !STATUSES.has(area.status)) {
        throw new Error('Unknown/duplicate guidance area or unsupported contextual review status.');
      }
      seen.add(area.areaId);
      if (!Array.isArray(area.recommendations)
        || (area.status === 'reviewed with recommendations') !== (area.recommendations.length > 0)) {
        throw new Error('Only reviewed with recommendations may contain recommendations; mark unresolved areas explicitly.');
      }
      const topics = REVIEW_TOPICS[area.areaId];
      if (!Array.isArray(area.observations) || area.observations.length !== topics.length) {
        throw new Error('Each area requires an observation for every defined review topic; explain unavailable evidence explicitly.');
      }
      const topicIds = new Set();
      const observations = area.observations.map(o => {
        if (!topics.includes(o.topicId) || topicIds.has(o.topicId)
          || !['reviewed', 'requires owner validation', 'unavailable'].includes(o.status)) {
          throw new Error('Unknown/duplicate review topic or unsupported observation status.');
        }
        topicIds.add(o.topicId);
        const cited = evidenceRefs(o.evidenceRefs, 'Topic observation', o.status === 'reviewed');
        if (o.status === 'reviewed' && !cited.some(ref => ref !== 'context')) {
          throw new Error('Reviewed topics require captured model evidence, not context alone.');
        }
        return { topicId: o.topicId, status: o.status, detail: text(o.detail, 'Topic observation'), evidenceRefs: cited };
      });
      if (area.status.startsWith('reviewed') && !observations.some(o => o.status === 'reviewed')) {
        throw new Error('A reviewed area requires at least one evidence-backed reviewed topic.');
      }
      if (area.status === 'unavailable' && observations.some(o => o.status === 'reviewed')) {
        throw new Error('An unavailable area cannot contain reviewed topics.');
      }
      return {
        areaId: area.areaId, status: area.status, detail: text(area.detail, 'Review detail'), observations,
        recommendations: area.recommendations.map(rec => {
          if (!Array.isArray(rec.evidenceRefs) || !rec.evidenceRefs.length || rec.evidenceRefs.some(ref => !refs.has(ref))) {
            throw new Error('Every recommendation must cite captured evidence refs or user-provided context.');
          }
          if ((rec.category !== undefined || report.reviewContractVersion === REVIEW_CONTRACT_VERSION)
            && !RECOMMENDATION_CATEGORIES.some(category => category.id === rec.category)) {
            throw new Error('Every recommendation must have one supported primary category.');
          }
          return {
            title: text(rec.title, 'Recommendation title'), evidenceRefs: [...new Set(rec.evidenceRefs)],
            reason: text(rec.reason, 'Recommendation reason'), recommendation: text(rec.recommendation, 'Recommended change'),
            ...(rec.impact !== undefined ? { impact: text(rec.impact, 'Recommendation impact') } : {}),
            documentationUrl: learnUrl(rec.documentationUrl),
            ...(rec.category !== undefined ? { category: rec.category } : {}),
            route: ['instructions', 'schema', 'answers'].includes(area.areaId)
              ? 'User configuration - Prep data for AI' : 'Model-owner review; no changes applied',
          };
        }),
      };
    });
    if (!Array.isArray(entry.questionCoverage) || entry.questionCoverage.length !== questions.length) {
      throw new Error('Review must map every supplied business question exactly once per model; use an empty array when none were supplied.');
    }
    const mapped = new Set();
    const questionCoverage = entry.questionCoverage.map(q => {
      if (!questions.some(question => question.id === q.questionId) || mapped.has(q.questionId)
        || !['mapped', 'needs clarification', 'unsupported', 'unavailable'].includes(q.status)) {
        throw new Error('Unknown/duplicate business question or unsupported coverage status.');
      }
      mapped.add(q.questionId);
      const dimensions = ['metric', 'grouping', 'dateBasis', 'filters'];
      if (!q.mapping || dimensions.some(d => typeof q.mapping[d] !== 'string' || !q.mapping[d].trim())) {
        throw new Error('Question mapping must explain metric, grouping, date basis and filters, including any unresolved requirement.');
      }
      const cited = evidenceRefs(q.evidenceRefs, 'Question mapping', q.status === 'mapped');
      if (q.status === 'mapped' && !cited.some(ref => ref !== 'context')) throw new Error('Mapped questions require model evidence.');
      let explanation;
      if (q.explanation !== undefined) {
        if (!q.explanation || typeof q.explanation !== 'object' || Array.isArray(q.explanation)) {
          throw new Error('Question explanation must contain summary, impact, action and validation text.');
        }
        explanation = Object.fromEntries(['summary', 'impact', 'action', 'validation']
          .map(field => [field, text(q.explanation[field], `Question explanation ${field}`)]));
      }
      return {
        questionId: q.questionId, status: q.status, detail: text(q.detail, 'Question coverage'),
        ...(explanation ? { explanation } : {}),
        mapping: Object.fromEntries(dimensions.map(d => [d, text(q.mapping[d], `Question ${d}`)])), evidenceRefs: cited,
      };
    });
    let suggestedTestPrompts;
    if (entry.suggestedTestPrompts !== undefined) {
      if (!Array.isArray(entry.suggestedTestPrompts) || entry.suggestedTestPrompts.length > 12) {
        throw new Error('Suggested test prompts must be an array of at most 12 items.');
      }
      suggestedTestPrompts = entry.suggestedTestPrompts.map(prompt => {
        if (!prompt || !['common', 'ambiguous', 'edge'].includes(prompt.category)
          || typeof prompt.text !== 'string' || !prompt.text.trim() || prompt.text.length > 1000) {
          throw new Error('Each suggested test prompt requires a supported category and nonempty text of at most 1000 characters.');
        }
        const cited = evidenceRefs(prompt.evidenceRefs, 'Suggested test prompt', true);
        const hasContext = ['businessContext', 'domain'].some(key =>
          typeof report.context?.[key] === 'string' && report.context[key].trim());
        if (cited.includes('context') && !hasContext && !questions.length) {
          throw new Error('Suggested test prompts cannot cite unavailable business context.');
        }
        return { category: prompt.category, text: prompt.text, evidenceRefs: cited };
      });
    }
    let reportReview;
    if (model.reportMetadata && entry.reportReview === undefined) {
      throw new Error('Review must explicitly cover collected report metadata or mark it unavailable.');
    }
    if (entry.reportReview !== undefined) {
      const input = entry.reportReview;
      if (!input || !model.reportMetadata || !['reviewed', 'unavailable'].includes(input.status)
        || !Array.isArray(input.recommendations) || (input.status === 'unavailable' && input.recommendations.length)) {
        throw new Error('Report review requires collected report metadata and a supported status.');
      }
      const reportRefs = new Set(model.reportMetadata.reports.filter(r => r.status === 'captured').flatMap(r =>
        [r.ref, ...(r.pages ?? []).flatMap(p => p.visuals.map(v => v.ref))]));
      if (input.status === 'reviewed' && !reportRefs.size) throw new Error('Report review requires captured report evidence.');
      reportReview = { status: input.status, detail: text(input.detail, 'Report review detail'),
        recommendations: input.recommendations.map(rec => {
          if (!Array.isArray(rec.evidenceRefs) || !rec.evidenceRefs.some(ref => reportRefs.has(ref))
            || rec.evidenceRefs.some(ref => !reportRefs.has(ref) && (!refs.has(ref) || ref === 'context'))) {
            throw new Error('Report recommendations must cite captured report evidence and only known model evidence refs.');
          }
          return { title: text(rec.title, 'Report recommendation title'), reason: text(rec.reason, 'Report recommendation reason'),
            recommendation: text(rec.recommendation, 'Report recommendation action'), evidenceRefs: [...new Set(rec.evidenceRefs)],
            documentationUrl: learnUrl(rec.documentationUrl) };
        }) };
    }
    reviewed.set(key, { reviewer, kind: 'Assistant/contextual judgment; not deterministic or owner approval', areas, questionCoverage,
      ...(suggestedTestPrompts !== undefined ? { suggestedTestPrompts } : {}),
      ...(reportReview ? { reportReview } : {}) });
  }
  return {
    ...report,
    contextualReviewAttachedAt: new Date().toISOString(),
    contextualReviewGuidance: {
      aiGuidance: RUBRIC.aiGuidance,
      modelingGuidance: RUBRIC.modelingGuidance,
      daxGuidance: RUBRIC.daxGuidance,
    },
    models: report.models.map(m => {
      const contextualReview = reviewed.get(`${m.workspaceId}/${m.id}`) ?? null;
      return {
        ...m, contextualReview,
        ...(contextualReview ? { guidanceCoverage: m.guidanceCoverage.map(area => ({
          ...area, status: contextualReview.areas.find(review => review.areaId === area.id).status,
        })) } : {}),
      };
    }),
  };
}
