import { isDeepStrictEqual } from 'node:util';
import { normalizeModel } from '../../scripts/lib/model.mjs';
import { assess } from '../../scripts/lib/assess.mjs';
import { AREAS, OPTIMIZE, INSTRUCTIONS } from '../../scripts/lib/guidance.mjs';

// Fictional metadata and authored review only; no rows, connections or deployed model.
export function serviceDeskScenario() {
  const column = (name, dataType, description, extra = {}) => ({ name, dataType, description, summarizeBy: 'none', ...extra });
  const key = name => column(name, 'int64', `Hidden relationship key: ${name}.`, { isHidden: true });
  const measure = (name, expression, description, formatString) => ({ name, expression, description, formatString });
  const link = (name, fromColumn, toTable, toColumn, isActive = true) => ({
    name, fromTable: 'Tickets', fromColumn, toTable, toColumn, isActive,
    fromCardinality: 'many', toCardinality: 'one', crossFilteringBehavior: 'oneDirection',
  });
  const tables = [
    { name: 'Tickets', description: 'One row per support ticket, not per status event. Current attributes only; no historical backlog snapshots.', columns: [
      column('Ticket ID', 'string', 'Business ticket identifier; uniqueness requires source testing.', { isHidden: true }),
      key('OpenedDateKey'), key('ResolvedDateKey'), key('TeamKey'), key('PriorityKey'),
      column('Status', 'string', 'Current status: Open, Pending or Resolved. Not a historical status.'),
      column('Resolution Hours', 'double', 'Elapsed calendar hours from opening to resolution; blank for unresolved tickets. Not business-hours duration.', { isHidden: true }),
      column('SLA Met', 'boolean', 'Source-provided SLA outcome. Policy version, pause rules and eligibility evidence were not supplied.', { isHidden: true }),
    ], measures: [
      measure('Tickets Opened', 'DISTINCTCOUNT(Tickets[Ticket ID])', 'Distinct tickets in the selected opening-date period, by current assigned team.', '#,##0'),
      measure('Tickets Resolved', "CALCULATE(DISTINCTCOUNT(Tickets[Ticket ID]), Tickets[Status] = \"Resolved\", USERELATIONSHIP(Tickets[ResolvedDateKey], 'Date'[DateKey]), CROSSFILTER(Tickets[OpenedDateKey], 'Date'[DateKey], NONE))",
        'Resolved tickets by resolution date, excluding the opening-date path; attributed to current assigned team.', '#,##0'),
      measure('Average Resolution Hours', 'SUM(Tickets[Resolution Hours])', 'Average elapsed calendar hours for resolved tickets, by resolution date.', '0.0 "hours"'),
      measure('SLA Compliance %', 'DIVIDE(CALCULATE(COUNTROWS(Tickets), Tickets[SLA Met] = TRUE()), COUNTROWS(Tickets))', '', '0.0%'),
    ] },
    { name: 'Date', description: 'Calendar-date dimension. No fiscal calendar required for supplied questions. Continuity and uniqueness are untested.', columns: [
      key('DateKey'), column('Date', 'dateTime', 'Calendar date.', { isKey: true }),
      column('Year', 'int64', 'Calendar year.'), column('Month Number', 'int64', 'Calendar month 1-12.', { isHidden: true }),
      column('Month', 'string', 'Month name; combine with Year.', { sortByColumn: 'Month Number' }),
    ], hierarchies: [{ name: 'Calendar', levels: [
      { name: 'Year', column: 'Year', ordinal: 0 }, { name: 'Month', column: 'Month', ordinal: 1 },
      { name: 'Day', column: 'Date', ordinal: 2 },
    ] }] },
    { name: 'Team', description: 'One row per current support team. Does not preserve team assignment at resolution time.', columns: [
      key('TeamKey'), column('Team Name', 'string', 'Current assigned support team.', { isDefaultLabel: true }),
    ] },
    { name: 'Priority', description: 'One row per support priority. Current classification, not priority at ticket opening.', columns: [
      key('PriorityKey'), column('Priority', 'string', 'Business priority: Critical, High, Normal or Low.', { isDefaultLabel: true }),
    ] },
  ];
  const model = { name: 'Contoso Service Desk - SYNTHETIC METADATA', compatibilityLevel: 1604, model: { culture: 'en-US', tables, relationships: [
    link('Ticket Opened Date', 'OpenedDateKey', 'Date', 'DateKey'),
    link('Ticket Resolved Date', 'ResolvedDateKey', 'Date', 'DateKey', false),
    link('Ticket Team', 'TeamKey', 'Team', 'TeamKey'), link('Ticket Priority', 'PriorityKey', 'Priority', 'PriorityKey'),
  ] } };
  const questions = [
    { id: 'SD1', question: 'How many tickets did each team resolve last calendar month?', metric: 'Distinct resolved tickets',
      grouping: 'Current assigned team', dateBasis: 'Resolution date; previous complete calendar month', filters: 'Resolved tickets only; all priorities' },
    { id: 'SD2', question: 'What was the average resolution time by priority last calendar month?', metric: 'Mean elapsed calendar hours for resolved tickets',
      grouping: 'Current priority', dateBasis: 'Resolution date; previous complete calendar month', filters: 'Exclude unresolved tickets; calendar hours, not business hours' },
    { id: 'SD3', question: 'Did each team meet its contractual SLA last month?', metric: 'Contractually eligible SLA compliance and approved target',
      grouping: 'Current assigned team', dateBasis: 'Contract-approved reporting period and date basis', filters: 'Eligibility, pause rules and targets require the missing policy evidence' },
    { id: 'SD4', question: 'How are tickets doing?', metric: 'unspecified', grouping: 'unspecified', dateBasis: 'unspecified', filters: 'unspecified' },
    { id: 'SD5', question: 'How many tickets were opened by priority last calendar month?', metric: 'Distinct tickets opened',
      grouping: 'Current priority', dateBasis: 'Opening date; previous complete calendar month', filters: 'All current statuses and teams' },
  ];
  return {
    slug: 'service-desk', name: model.name, questions,
    parts: {
      'model.bim': JSON.stringify(model, null, 2),
      'Copilot/schema.json': JSON.stringify({
        $schema: 'https://developer.microsoft.com/json-schemas/fabric/item/semanticModel/copilot/schema/1.0.0/schema.json',
        tables: tables.map(t => ({ name: t.name, visibility: 'Visible',
          columns: t.columns.map(c => ({ name: c.name, visibility: c.isHidden ? 'Hidden' : 'Visible' })),
          measures: (t.measures ?? []).map(m => ({ name: m.name, visibility: 'Visible' })) })),
      }, null, 2),
      'Copilot/Instructions/instructions.md': `Fictional service-desk UI example, not production guidance.
Use Tickets Opened for opening-date questions and Tickets Resolved for resolution-date questions.
Use current Team and Priority classifications; do not claim historical ownership.
Resolution time uses elapsed calendar hours, not working hours.
For every ticket measure, always use the active opening-date relationship.
Ask for clarification when tickets doing or performance has no defined metric and period.
Do not certify contractual SLA attainment without approved eligibility, pause rules and targets.`,
    },
    expectations: { expectedAutomatedIssueIds: ['SM-AI-202'],
      questionStatuses: ['mapped', 'unsupported', 'unavailable', 'needs clarification', 'mapped'],
      knownGaps: ['Average resolution sums hours and retains opening-date behavior.', 'Instructions contradict resolved-date routing.', 'SLA policy evidence is unavailable.'] },
  };
}

export function serviceDeskReview(report) {
  const scenario = serviceDeskScenario();
  const model = report.models[0];
  if (report.models.length !== 1 || model.name !== scenario.name
    || model.source !== 'Bundled synthetic fixture; no tenant connection or scan'
    || !isDeepStrictEqual(report.context.questions, scenario.questions)
    || !isDeepStrictEqual(model.reviewEvidence.map(({ source, ...e }) => e),
      assess(normalizeModel(scenario.parts)).reviewEvidence.map(({ source, ...e }) => e))) {
    throw new Error('Service-desk review requires the exact synthetic metadata snapshot and questions.');
  }
  const refs = names => names.map(name => {
    if (name === 'context') return name;
    const matches = model.reviewEvidence.filter(e => e.name === name);
    if (matches.length !== 1) throw new Error(`Missing or ambiguous service-desk evidence: ${name}`);
    return matches[0].ref;
  });
  const observation = (topicId, detail, names, status = 'reviewed') => ({ topicId, detail, evidenceRefs: refs(names), status });
  const recommendation = (title, reason, change, names, documentationUrl = OPTIMIZE) => ({
    title, reason, recommendation: change, evidenceRefs: refs(names), documentationUrl,
  });
  const topics = {
    context: [observation('question-coverage', 'SD1 and SD5 have candidate date/measure routes; SD2 conflicts with its calculation; SD3 lacks approved contract evidence; SD4 has no defined business intent. No question was executed.', ['context', 'Tickets[Tickets Resolved]', 'Tickets[Tickets Opened]', 'Tickets[Average Resolution Hours]'])],
    architecture: [
      observation('grain-and-roles', 'Tickets declares one row per ticket; Date, Team and Priority are dimensions. No status events or backlog snapshots exist in the capture; current classification cannot establish historical ownership. Actual row grain and key uniqueness were not tested.', ['Tickets', 'Date', 'Team', 'Priority']),
      observation('filter-paths', 'Four many-to-one, single-direction relationships connect Tickets to dimensions. Opening date is active; resolution date is intentionally inactive and invoked by Tickets Resolved while opening-date propagation is disabled. Runtime paths remain untested.', ['Ticket Opened Date', 'Ticket Resolved Date', 'Ticket Team', 'Ticket Priority', 'Tickets[Tickets Resolved]']),
      observation('dates-and-sorting', 'Calendar hierarchy references existing Year, Month and Date columns; Month sorts by Month Number. The opening and resolution roles must remain distinct. Date continuity, unknown keys and complete months need testing.', ['Date[Calendar]', 'Date[Month]', 'Date[Month Number]', 'Ticket Opened Date', 'Ticket Resolved Date']),
      observation('measure-aggregation', 'All four expressions were read. Opened and Resolved use distinct ticket IDs; Resolved switches date roles. Average Resolution Hours sums hours and does not switch dates despite its description. SLA divides source-flag true rows by all rows; eligibility is not established.', ['Tickets[Tickets Opened]', 'Tickets[Tickets Resolved]', 'Tickets[Average Resolution Hours]', 'Tickets[SLA Compliance %]']),
      observation('units-and-formats', 'Counts use whole-number formats, duration displays hours and SLA displays percentage. The calendar-hour unit is described; no business-hours calendar is captured. Correct display units do not fix the duration aggregation.', ['Tickets[Average Resolution Hours]', 'Tickets[Resolution Hours]', 'Tickets[SLA Compliance %]', 'Tickets[Tickets Opened]']),
    ],
    naming: [observation('vocabulary-and-ambiguity', 'Team Name and Priority are useful business labels. Tickets doing does not define workload, throughput, speed or service compliance. Average Resolution Hours sounds appropriate but conflicts with its expression; naming alone cannot establish correctness.', ['Team[Team Name]', 'Priority[Priority]', 'Tickets[Average Resolution Hours]', 'context'])],
    descriptions: [
      observation('meaning-and-consistency', 'Most visible objects have useful descriptions; SLA Compliance % has none. Average Resolution Hours claims a mean evaluated by resolution date, while its expression is a sum using the default opening-date context. Current versus historical team attribution is explicitly described.', ['Tickets[SLA Compliance %]', 'Tickets[Average Resolution Hours]', 'Team']),
      observation('calculation-item-guidance', 'The captured table inventory has no calculation groups or items; calculation-item guidance has no objects to inspect in this snapshot.', ['Tickets', 'Date', 'Team', 'Priority']),
    ],
    instructions: [
      observation('metric-and-date-routing', 'Instructions name Opened and Resolved routes and calendar-hour semantics, but the blanket active-opening-date rule contradicts resolved-ticket questions. Unspecified performance questions should be clarified.', ['Returned model AI instructions', 'Tickets[Tickets Resolved]', 'context']),
      observation('model-contradictions', 'Average duration has a calculation/description conflict that instructions cannot repair. The instruction to always use opening date contradicts both its earlier routing guidance and the explicit resolved measure.', ['Returned model AI instructions', 'Tickets[Average Resolution Hours]', 'Tickets[Tickets Resolved]']),
    ],
    schema: [
      observation('question-scope', 'Returned schema includes the four business tables, all four measures and visible grouping/date fields. Keys, duration input and SLA flag remain hidden from direct selection; schema presence does not establish metric quality.', ['Returned AI schema (may be unsupported)', 'Tickets', 'Team', 'Priority', 'Date']),
      observation('dependency-limitations', 'No resolved dependency graph or effective runtime Auto selection was captured. Hidden keys and measure inputs may still support model calculations; do not expose them just to silence an evidence limitation.', [], 'unavailable'),
    ],
    answers: [observation('available-answer-evidence', 'No Verified Answer content, triggers or visuals were returned. Supplied questions are test candidates, not existing Verified Answers or trusted results.', [], 'unavailable')],
    validation: [observation('review-boundaries', 'This is synthetic metadata with no rows, partitions or source connections. No tenant access, RLS/OLS enforcement, refresh, licensing, data profiling, SLA policy verification, DAX execution or AI answers were tested.', ['context'], 'requires owner validation')],
  };
  const recommendations = {
    architecture: [recommendation('Correct the average resolution calculation and date role',
      'The measure sums hours and uses opening-date context, contradicting the requested average by resolution month.',
      'Calculate the mean elapsed hours for resolved tickets, use the resolution-date relationship and disable opening-date propagation. Confirm unresolved-ticket and blank-duration handling before comparing with trusted results.',
      ['Tickets[Average Resolution Hours]', 'Tickets[Resolution Hours]', 'Ticket Resolved Date', 'Ticket Opened Date'])],
    descriptions: [recommendation('Explain what the SLA percentage actually counts',
      'SLA Compliance % has no description and divides source-flag successes by all filtered ticket rows. Contract eligibility and targets are unknown.',
      'Document the captured flag, numerator, denominator and date basis as a provisional source metric. Do not describe it as contractual attainment until the owner supplies and approves the SLA policy.',
      ['Tickets[SLA Compliance %]', 'Tickets[SLA Met]'])],
    instructions: [recommendation('Remove the conflicting opening-date instruction',
      'The always-use-opening-date rule conflicts with resolution questions and the dedicated resolved measure.',
      'Specify opening date for tickets opened and resolution date for resolved counts and resolution duration. Retain the clarification requirement and current-team attribution caveat.',
      ['Returned model AI instructions', 'Tickets[Tickets Resolved]'], INSTRUCTIONS)],
  };
  const areas = AREAS.map(area => ({
    areaId: area.id, observations: topics[area.id], recommendations: (recommendations[area.id] ?? []).map(rec => ({
      ...rec, category: area.id === 'architecture' ? 'dax' : 'ai-readiness',
    })),
    status: area.id === 'answers' ? 'unavailable' : area.id === 'validation' ? 'requires owner validation'
      : recommendations[area.id]?.length ? 'reviewed with recommendations' : 'reviewed without recommendations',
    detail: {
      context: 'Five supplied questions have been reviewed. Two have candidate support, one needs a calculation change, one lacks contract evidence and one needs clarification. No answers were tested.',
      architecture: 'The ticket star and explicit resolved-date measure are strengths. Average resolution aggregation and date routing require correction.',
      naming: 'Business-facing names are clear enough for the defined questions. The vague performance question requires a business definition.',
      descriptions: 'Descriptions communicate current attribution and calendar-hour units, but average duration contradicts its expression and SLA lacks a definition.',
      instructions: 'Useful date and ambiguity guidance is undermined by a contradictory blanket opening-date rule.',
      schema: 'Returned scope contains candidate fields and measures for defined questions. Dependency resolution and effective runtime scope remain unavailable.',
      answers: 'No Verified Answer content is available to inspect. Candidate questions are not approved or verified answers.',
      validation: 'The synthetic metadata review is complete, not a live tenant scan or answer validation. Owner confirmation and runtime testing remain necessary.',
    }[area.id],
  }));
  const questionData = [
    ['mapped', 'Resolved count switches to resolution date and uses current Team.',
      ['Tickets[Tickets Resolved]', 'Ticket Resolved Date', 'Ticket Opened Date', 'Team[Team Name]'],
      ['Tickets Resolved counts distinct resolved ticket IDs.', 'Team Name through Ticket Team; current assigned team, not historical resolver.', 'Inactive resolved-date path explicitly activated; opening-date path disabled; previous complete calendar month.', 'Resolved status; all priorities.'],
      ['The resolved-ticket count uses resolution date and supports a current-team breakdown.', 'The model appears to support the requested count, but conflicting AI instructions could still route the question incorrectly.', 'Correct the conflicting opening-date instruction, then test the question using the dedicated resolved-ticket measure.', 'Compare with a trusted ticket list for an explicit month, including tickets opened earlier and reassigned to another team.']],
    ['unsupported', 'Average Resolution Hours is SUM, not a mean, and does not activate the resolution-date path.',
      ['Tickets[Average Resolution Hours]', 'Tickets[Resolution Hours]', 'Ticket Resolved Date', 'Ticket Priority'],
      ['SUM of resolution hours conflicts with the required mean.', 'Priority through Ticket Priority; current classification.', 'The measure retains opening date instead of the requested resolution month.', 'Resolved tickets only; exclude unresolved tickets and confirm blank-duration treatment.'],
      ['Average Resolution Hours adds ticket durations together instead of averaging them, and filters by opening date rather than resolution date.', 'The answer could show a large total duration for the wrong set of tickets instead of a typical resolution time.', 'Calculate the mean for resolved tickets and use resolution date instead of opening date. Keep the calendar-hour definition.', 'Compare with the mean duration from a trusted resolved-ticket list for a specific month, including blank durations and tickets opened earlier.']],
    ['unavailable', 'The model contains a source SLA flag, but contract eligibility, pause rules, approved target and reporting date policy were not supplied.',
      ['Tickets[SLA Compliance %]', 'Tickets[SLA Met]', 'Team[Team Name]'],
      ['Captured ratio is flag-true rows divided by all filtered rows; contractual denominator and target cannot be established.', 'Current Team exists; contractual team attribution is unconfirmed.', 'Contract reporting period and date basis require the missing policy.', 'Eligibility, pauses and target thresholds cannot be inferred from the source flag.'],
      ['A source SLA flag exists, but the contract rules and approved targets were not supplied.', 'A percentage in the model is not enough to decide whether a team met its contractual commitment.', 'Obtain the approved SLA policy, including eligible tickets, pause rules, reporting date and team targets, before judging the calculation.', 'After the policy is approved, compare team results with the contractual service report and test excluded, paused and unresolved tickets.']],
    ['needs clarification', 'No metric, grouping, period or scope is specified.',
      ['Tickets[Tickets Opened]', 'Tickets[Tickets Resolved]', 'Tickets[Average Resolution Hours]'],
      ['Unspecified: intake, resolved count, duration or SLA.', 'Unspecified: team, priority or overall.', 'Unspecified: opening or resolution date and reporting period.', 'Unspecified statuses and priorities.'],
      ['Tickets doing does not specify whether you mean workload, resolved tickets, resolution time or SLA performance.', 'AI could select a reasonable-looking metric that does not answer the question you intended.', 'Choose the metric, period and breakdown first, such as resolved tickets by current team last calendar month.', 'Have the owner approve the precise question, then compare the AI answer with the agreed source report.']],
    ['mapped', 'Distinct opened-ticket count uses the active opening-date path and current Priority.',
      ['Tickets[Tickets Opened]', 'Ticket Opened Date', 'Ticket Priority', 'Priority[Priority]'],
      ['Tickets Opened is DISTINCTCOUNT of ticket ID.', 'Priority through Ticket Priority; current classification.', 'Active opening date; previous complete calendar month.', 'All statuses and teams; current priority.'],
      ['The model has a distinct opened-ticket count and a current-priority breakdown using opening date.', 'There is a plausible path for this question without needing a new calculation; the returned numbers still need checking.', 'Test the question for an explicit calendar month and make clear that priority means the current classification.', 'Compare counts with a trusted ticket extract by opening date and current priority, including tickets later resolved or reprioritized.']],
  ];
  return { runId: report.runId, reviewer: 'Authored review of exact fictional service-desk snapshot; not a live assessment or owner approval',
    models: [{ id: model.id, workspaceId: model.workspaceId, areas,
      questionCoverage: questionData.map(([status, detail, names, mapping, explanation], index) => ({
        questionId: scenario.questions[index].id, status, detail, evidenceRefs: refs([...names, 'context']),
        mapping: Object.fromEntries(['metric', 'grouping', 'dateBasis', 'filters'].map((key, i) => [key, mapping[i]])),
        explanation: Object.fromEntries(['summary', 'impact', 'action', 'validation'].map((key, i) => [key, explanation[i]])),
      })) }] };
}
