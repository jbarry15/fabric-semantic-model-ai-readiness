import { isDeepStrictEqual } from 'node:util';
import { normalizeModel } from '../../scripts/lib/model.mjs';
import { assess } from '../../scripts/lib/assess.mjs';
import { AREAS, OPTIMIZE, AI_SCHEMA, INSTRUCTIONS } from '../../scripts/lib/guidance.mjs';

// Exact fictional snapshots and authored judgments, not an arbitrary-model review engine.
const col = (name, dataType, description, extra = {}) => ({ name, dataType, description, summarizeBy: 'none', ...extra });
const key = name => col(name, 'int64', `Hidden relationship key ${name}.`, { isHidden: true });
const metric = (name, expression, description, formatString = '#,##0') => ({ name, expression, description, formatString });
const relation = (name, fromTable, fromColumn, toTable, toColumn) => ({
  name, fromTable, fromColumn, toTable, toColumn, fromCardinality: 'many', toCardinality: 'one',
  crossFilteringBehavior: 'oneDirection', isActive: true,
});
const calendar = () => ({ name: 'Date', description: 'One row per calendar date. Calendar periods only; continuity and source values are untested.', columns: [
  key('DateKey'), col('Date', 'dateTime', 'Calendar date.', { isKey: true }), col('Year', 'int64', 'Calendar year.'),
  col('Month Number', 'int64', 'Month number within year.', { isHidden: true }),
  col('Month', 'string', 'Calendar month; use with year.', { sortByColumn: 'Month Number' }),
], hierarchies: [{ name: 'Calendar', levels: [
  { name: 'Year', column: 'Year', ordinal: 0 }, { name: 'Month', column: 'Month', ordinal: 1 },
  { name: 'Day', column: 'Date', ordinal: 2 },
] }] });
const question = (id, text, metric, grouping, dateBasis, filters) => ({ id, question: text, metric, grouping, dateBasis, filters });
const answer = (status, summary, impact, action, validation, mapping, names) => ({
  status, explanation: { summary, impact, action, validation }, mapping, names,
});

function finance() {
  const tables = [
    { name: 'Ledger', description: 'One row per posted journal line. Amount USD is a signed reporting-currency amount; accounting sign policy requires owner confirmation.', columns: [
      key('DateKey'), key('DepartmentKey'), col('Journal ID', 'string', 'Journal identifier repeated across lines.', { isHidden: true }),
      col('Amount USD', 'decimal', 'Signed posted amount in reporting USD.', { isHidden: true }),
    ], measures: [
      metric('Actual Spend USD', 'SUM(Ledger[Amount USD])', 'Signed posted ledger amount; confirm accounting sign convention.', '$#,##0.00'),
      metric('Budget USD', 'SUM(Budget[Amount USD])', 'Approved monthly department budget, not allocated to journal lines.', '$#,##0.00'),
      metric('Budget Variance USD', '[Actual Spend USD] - [Budget USD]', 'Actual minus budget. Positive means overspend only under the approved expense sign policy.', '$#,##0.00'),
      metric('Journals', 'DISTINCTCOUNT(Ledger[Journal ID])', 'Distinct journal identifiers, not journal lines.'),
    ] },
    calendar(),
    { name: 'Department', description: 'One row per current department. Historical reorganizations are not represented.', columns: [
      key('DepartmentKey'), col('Department Name', 'string', 'Current department label.', { isDefaultLabel: true }),
    ] },
    { name: 'Budget', description: 'One row per approved calendar month and department. Disconnected pending an approved monthly filter design.', columns: [
      col('Month Start', 'dateTime', 'First date of budget month.'), key('DepartmentKey'),
      col('Amount USD', 'decimal', 'Approved monthly departmental budget in USD.', { isHidden: true }),
    ] },
  ];
  return {
    slug: 'finance', name: 'Contoso Finance Planning - SYNTHETIC METADATA', fact: 'Ledger', dimension: 'Department',
    tables, relationships: [relation('Ledger Date', 'Ledger', 'DateKey', 'Date', 'DateKey'), relation('Ledger Department', 'Ledger', 'DepartmentKey', 'Department', 'DepartmentKey')],
    instructions: 'Fictional finance sample. Use Actual Spend USD for signed posted amounts and Journals for distinct journal IDs. Use calendar posting dates. Budget Variance USD is approved for department and month questions without further modeling.',
    questions: [
      question('FIN1', 'What was the signed posted amount by department last calendar month?', 'Signed posted USD amount', 'Current department', 'Posting date; previous complete calendar month', 'Posted ledger lines only'),
      question('FIN2', 'Which departments exceeded budget last calendar month?', 'Actual minus approved monthly department budget', 'Current department', 'Posting month aligned to budget month', 'Owner-approved expense sign convention'),
      question('FIN3', 'How many journals were posted last calendar month?', 'Distinct journal identifiers', 'Overall total', 'Posting date; previous complete calendar month', 'Posted journals only'),
    ],
    answers: [
      answer('mapped', 'The model can sum signed posted USD amounts by current department and posting month.',
        'There is a candidate route for this precise question; signed ledger amounts should not automatically be called positive expense.',
        'Test the signed totals and confirm the accounting sign convention with the finance owner.',
        'Reconcile department totals to the posted ledger for an explicit complete month, including reversals.',
        ['Ledger[Actual Spend USD] sums signed USD.', 'Department Name via Ledger Department.', 'Posting Date via Ledger Date; previous complete month.', 'Posted lines; reversals retain their sign.'],
        ['Ledger[Actual Spend USD]', 'Ledger Date', 'Ledger Department', 'Department[Department Name]']),
      answer('unsupported', 'Budget is disconnected, so selecting a department or month does not filter its amount through the captured relationships.',
        'The same overall budget could be compared with each department, producing misleading overspend results.',
        'Approve and implement month-and-department budget filtering at the correct grain; clarify expense signs and revise the premature approval instruction.',
        'Test at least two departments and two months against approved budget totals, including grand totals and reversals.',
        ['Variance references Actual Spend USD and an unfiltered Budget USD.', 'No Budget-to-Department relationship or virtual filter is captured.', 'Budget Month Start is disconnected from Date.', 'Expense sign interpretation requires approval.'],
        ['Ledger[Budget Variance USD]', 'Ledger[Budget USD]', 'Budget', 'Returned model AI instructions']),
      answer('mapped', 'Journals counts distinct journal IDs rather than journal lines, using posting date.',
        'This avoids interpreting the number of accounting entries as the number of journals, subject to identifier quality.',
        'Test distinct journal counts and confirm that journal IDs are unique across the reporting scope.',
        'Compare with the ledger journal register for a month containing multi-line journals.',
        ['Journals uses DISTINCTCOUNT of Journal ID.', 'No breakdown requested.', 'Ledger Date; previous complete calendar month.', 'Posted journals; identifier uniqueness is untested.'],
        ['Ledger[Journals]', 'Ledger[Journal ID]', 'Ledger Date']),
    ],
    observations: {
      'grain-and-roles': ['Ledger is journal-line grain; Budget is month/department grain. Date and Department are dimensions. Budget must not be joined to individual ledger lines as an allocation shortcut.', ['Ledger', 'Budget', 'Date', 'Department']],
      'filter-paths': ['Active single-direction many-to-one paths filter Ledger by date and department. Budget has no relationship, and Budget USD is a simple SUM without virtual filtering.', ['Ledger Date', 'Ledger Department', 'Budget', 'Ledger[Budget USD]']],
      'dates-and-sorting': ['Calendar levels and Month sort refer to existing columns. Ledger uses posting dates; Budget has month-start grain with no approved date routing. Date coverage remains untested.', ['Date[Calendar]', 'Date[Month]', 'Date[Month Number]', 'Budget[Month Start]', 'Ledger Date']],
      'measure-aggregation': ['All four expressions were read: signed actual and budget sums, their variance, and distinct journal count. Budget aggregation has no date/department routing. Distinct journal identity and ledger sign semantics need owner confirmation.', ['Ledger[Actual Spend USD]', 'Ledger[Budget USD]', 'Ledger[Budget Variance USD]', 'Ledger[Journals]']],
      'units-and-formats': ['Monetary measures use dollar formats and journal counts whole numbers. USD is explicit, but expense sign interpretation is not established by display format.', ['Ledger[Actual Spend USD]', 'Ledger[Budget USD]', 'Ledger[Journals]']],
      'vocabulary-and-ambiguity': ['Actual Spend USD sounds like positive expense, while metadata declares signed posted amounts. FIN1 deliberately asks for signed totals; overspend interpretation still needs an approved convention.', ['Ledger[Actual Spend USD]', 'Ledger[Amount USD]', 'context']],
      'meaning-and-consistency': ['Descriptions state signed amounts and disconnected monthly budget. The instruction claiming variance is approved conflicts with that disconnected design.', ['Ledger', 'Budget', 'Ledger[Budget Variance USD]', 'Returned model AI instructions']],
      'metric-and-date-routing': ['Posting-date routing for actuals and journals is explicit. No working budget-month routing is captured, despite the instruction approving variance by month and department.', ['Returned model AI instructions', 'Ledger Date', 'Budget']],
      'model-contradictions': ['The approval claim for department budget variance conflicts with Budget being disconnected and Budget USD lacking virtual filters.', ['Returned model AI instructions', 'Budget', 'Ledger[Budget USD]']],
    },
    changes: [
      ['architecture', 'Align budget filters to month and department', 'Disconnected Budget USD does not follow the department/month filters used for actuals.', 'Design budget filtering at month/department grain, confirm accounting signs, and reconcile both detail and grand totals. Do not copy monthly budgets onto journal lines.', ['Budget', 'Ledger[Budget USD]', 'Ledger[Budget Variance USD]']],
      ['instructions', 'Remove premature budget approval wording', 'AI guidance calls variance approved before its filter design supports the requested breakdown.', 'Explain the budget limitation until the owner implements and tests an approved design.', ['Returned model AI instructions', 'Budget'], INSTRUCTIONS],
    ],
  };
}

function workforce() {
  return {
    slug: 'workforce', name: 'Contoso Workforce - SYNTHETIC METADATA', fact: 'Workforce Snapshot', dimension: 'Department',
    tables: [
      { name: 'Workforce Snapshot', description: 'One row per employee per calendar month-end snapshot. Includes employed staff; employment type is in Employee. Headcount is not additive across months.', columns: [
        key('DateKey'), key('DepartmentKey'), key('EmployeeKey'),
        col('Headcount Unit', 'int64', 'One per employed person at snapshot date.', { isHidden: true }),
        col('FTE', 'double', 'Contracted full-time-equivalent amount at snapshot date.', { isHidden: true }),
      ], measures: [
        metric('Headcount', "SUM('Workforce Snapshot'[Headcount Unit])", 'Employed people at the final selected calendar date. Do not sum monthly balances.'),
        metric('Closing FTE', "CALCULATE(SUM('Workforce Snapshot'[FTE]), LASTDATE('Date'[Date]))", 'Contracted FTE at final selected calendar date; no carry-forward for missing snapshots.', '0.00'),
        metric('Permanent Headcount', "CALCULATE([Headcount], Employee[Employment Type] = \"Permanent\")", 'Permanent employed people at the selected month end.'),
      ] },
      calendar(),
      { name: 'Department', description: 'One row per department. Snapshot rows capture the department at that snapshot.', columns: [
        key('DepartmentKey'), col('Department Name', 'string', 'Department assigned at the snapshot.', { isDefaultLabel: true }),
      ] },
      { name: 'Employee', description: 'Synthetic employee classification only. Employment Type is current, not effective-dated. No names or real employee data are included.', columns: [
        key('EmployeeKey'), col('Employment Type', 'string', 'Current classification: Permanent or Contractor. Not historical.'),
      ] },
    ],
    relationships: [relation('Snapshot Date', 'Workforce Snapshot', 'DateKey', 'Date', 'DateKey'),
      relation('Snapshot Department', 'Workforce Snapshot', 'DepartmentKey', 'Department', 'DepartmentKey'),
      relation('Snapshot Employee', 'Workforce Snapshot', 'EmployeeKey', 'Employee', 'EmployeeKey')],
    instructions: 'Fictional workforce sample. FTE is not headcount. Use Closing FTE for month-end FTE. Headcount is additive across months, so sum it for quarterly headcount. Use current Employment Type for all history.',
    questions: [
      question('HR1', 'What was headcount by department at the end of last quarter?', 'Employed people at quarter-final snapshot only', 'Department at snapshot', 'Last completed calendar quarter; final day only', 'All employment types'),
      question('HR2', 'What was FTE by department at last month end?', 'Contracted FTE at final day', 'Department at snapshot', 'Previous complete calendar month; final day', 'All employment types; no carry-forward'),
      question('HR3', 'What was permanent headcount by department one year ago?', 'Employees permanent at historical snapshot', 'Department at historical snapshot', 'Calendar month end one year before explicit as-of month', 'Historical employment classification, not current'),
    ],
    answers: [
      answer('unsupported', 'Headcount adds snapshot balances across selected dates instead of selecting the final quarter-end snapshot.',
        'The same person could be counted once for every month in a quarter, inflating the result.',
        'Restrict headcount to the final snapshot date and remove the instruction to sum it across months.',
        'Compare a full-quarter selection with the single quarter-end HR balance, including missing final snapshots.',
        ['Headcount is SUM of Headcount Unit without a final-date restriction.', 'Snapshot Department provides historical department.', 'Snapshot Date filters all selected months unless restricted.', 'All employment types; no summing across dates.'],
        ['Workforce Snapshot[Headcount]', 'Workforce Snapshot', 'Snapshot Date', 'Returned model AI instructions']),
      answer('mapped', 'Closing FTE selects the last calendar date and sums contracted FTE by snapshot department.',
        'FTE accounts for part-time contracts and differs from the number of people; this candidate calculation keeps that distinction.',
        'Test the closing FTE measure and clearly report missing month-end snapshots instead of carrying values forward.',
        'Reconcile department FTE with the approved month-end HR extract, including part-time staff and absent final-day data.',
        ['Closing FTE sums FTE only at LASTDATE.', 'Department through Snapshot Department.', 'Snapshot Date; final day of previous complete month.', 'All employment types; no carry-forward.'],
        ['Workforce Snapshot[Closing FTE]', 'Workforce Snapshot[FTE]', 'Snapshot Department', 'Snapshot Date']),
      answer('unsupported', 'Employment Type contains only the current classification, so it cannot identify who was permanent at the historical snapshot.',
        'Someone who changed from contractor to permanent could be classified as permanent in an earlier period when they were not.',
        'Capture employment type at snapshot time or adopt an approved effective-dated design; also fix the non-additive headcount measure.',
        'Test known employment-type changes against historical HR records and reconcile the requested month-end population.',
        ['Permanent Headcount inherits Headcount summation and filters current Employment Type.', 'Historical department is in snapshots; historical employment type is absent.', 'Explicit month-end one year before as-of month.', 'Permanent at historical date, not permanent today.'],
        ['Workforce Snapshot[Permanent Headcount]', 'Employee[Employment Type]', 'Employee', 'Workforce Snapshot[Headcount]']),
    ],
    observations: {
      'grain-and-roles': ['Workforce Snapshot is employee/month-end grain. Date, Department and Employee are dimensions. FTE and people are different measures; current employee classification is not historical.', ['Workforce Snapshot', 'Date', 'Department', 'Employee']],
      'filter-paths': ['Three active one-direction many-to-one paths filter snapshots by date, department and current employee classification. No historical Employment Type is captured.', ['Snapshot Date', 'Snapshot Department', 'Snapshot Employee', 'Employee[Employment Type]']],
      'dates-and-sorting': ['Month sorts to Month Number and Calendar hierarchy references present columns. LASTDATE in Closing FTE chooses the final selected calendar date; actual final-day snapshot completeness is untested.', ['Date[Month]', 'Date[Month Number]', 'Date[Calendar]', 'Workforce Snapshot[Closing FTE]']],
      'measure-aggregation': ['All three measures were read. Headcount adds snapshots across dates, Closing FTE restricts the date, and Permanent Headcount inherits the headcount defect while filtering current employment type.', ['Workforce Snapshot[Headcount]', 'Workforce Snapshot[Closing FTE]', 'Workforce Snapshot[Permanent Headcount]']],
      'units-and-formats': ['Headcount is whole people and FTE uses two decimals. Metadata explicitly distinguishes them; correct formats do not prevent non-additive snapshot errors.', ['Workforce Snapshot[Headcount]', 'Workforce Snapshot[Closing FTE]', 'Workforce Snapshot[FTE]']],
      'vocabulary-and-ambiguity': ['Headcount, permanent headcount and FTE have distinct business meanings. Permanent at the historical date cannot be inferred from permanent today.', ['Workforce Snapshot[Headcount]', 'Workforce Snapshot[Permanent Headcount]', 'Employee[Employment Type]', 'context']],
      'meaning-and-consistency': ['Headcount description specifies final date while its expression is unrestricted SUM. Employee correctly states current-only classification, conflicting with historical interpretation in instructions.', ['Workforce Snapshot[Headcount]', 'Employee', 'Returned model AI instructions']],
      'metric-and-date-routing': ['Closing FTE routing is described, but instructions incorrectly make headcount additive and apply current employment type to history.', ['Returned model AI instructions', 'Workforce Snapshot[Closing FTE]', 'Employee[Employment Type]']],
      'model-contradictions': ['The instruction to sum quarterly headcount conflicts with non-additive snapshot grain; the instruction to use current employment type for all history conflicts with HR3.', ['Returned model AI instructions', 'Workforce Snapshot', 'context']],
    },
    changes: [
      ['architecture', 'Make headcount a closing snapshot measure', 'SUM adds monthly headcount balances, and Permanent Headcount inherits that calculation.', 'Use the final requested snapshot for headcount and its derived measures; define missing-snapshot behavior and reconcile quarter totals.', ['Workforce Snapshot[Headcount]', 'Workforce Snapshot[Permanent Headcount]', 'Workforce Snapshot'], undefined, 'dax'],
      ['architecture', 'Preserve historical employment classification', 'Employee contains only current Employment Type, not type at the historical snapshot.', 'Obtain snapshot-time employment classification or an approved effective-dated design before answering historical permanent headcount.', ['Employee', 'Employee[Employment Type]', 'context']],
      ['instructions', 'Correct snapshot and historical classification guidance', 'Instructions encourage summing people across months and using current type for all history.', 'Describe closing snapshot semantics and explicitly limit current classification until historical data is captured.', ['Returned model AI instructions', 'Workforce Snapshot'], INSTRUCTIONS],
    ],
  };
}

function subscriptions() {
  return {
    slug: 'subscriptions', name: 'Contoso Subscription Revenue - SYNTHETIC METADATA', fact: 'Subscription Snapshot', dimension: 'Plan',
    tables: [
      { name: 'Subscription Snapshot', description: 'One row per active subscription at month end. Billing Amount USD is per billing cycle. Annual billing must be divided by 12 for MRR; totals must use one snapshot.', columns: [
        key('DateKey'), key('PlanKey'), col('Subscription ID', 'string', 'Subscription identity within a month-end snapshot.', { isHidden: true }),
        col('Billing Cycle', 'string', 'Monthly or Annual.'),
        col('Billing Amount USD', 'decimal', 'Amount per billing cycle in USD; not necessarily monthly.', { isHidden: true }),
        col('Cancelled Flag', 'boolean', 'Cancellation flag on a captured active subscription; not a complete cancellation event history.', { isHidden: true }),
      ], measures: [
        metric('MRR USD', "CALCULATE(SUM('Subscription Snapshot'[Billing Amount USD]), LASTDATE('Date'[Date]))", 'Monthly recurring revenue at the final selected snapshot, with annual billing normalized to months.', '$#,##0.00'),
        metric('ARR USD', '[MRR USD] * 12', 'Annualized monthly recurring revenue, not cash collected.', '$#,##0.00'),
        metric('Active Subscriptions', "CALCULATE(DISTINCTCOUNT('Subscription Snapshot'[Subscription ID]), LASTDATE('Date'[Date]))", 'Distinct active subscriptions at final selected snapshot.', '#,##0'),
        metric('Churn %', "DIVIDE(CALCULATE(COUNTROWS('Subscription Snapshot'), 'Subscription Snapshot'[Cancelled Flag] = TRUE()), COUNTROWS('Subscription Snapshot'))", 'Churn %', '0.0%'),
      ] },
      calendar(),
      { name: 'Plan', description: 'One row per current commercial plan. Pricing history is not included.', columns: [
        key('PlanKey'), col('Plan Name', 'string', 'Current commercial plan label.', { isDefaultLabel: true }),
      ] },
    ],
    relationships: [relation('Subscription Date', 'Subscription Snapshot', 'DateKey', 'Date', 'DateKey'),
      relation('Subscription Plan', 'Subscription Snapshot', 'PlanKey', 'Plan', 'PlanKey')],
    instructions: 'Fictional subscription sample. MRR and ARR use final month-end snapshots, not cash receipts. Every Billing Amount USD is already monthly; do not normalize annual billing. Active Subscriptions counts subscriptions, not customers. Ask whether churn means lost subscriptions or lost revenue before selecting a metric.',
    hiddenSchemaMeasures: ['MRR USD', 'ARR USD'],
    questions: [
      question('SUB1', 'What was MRR by plan at last month end?', 'Monthly recurring USD normalized by billing cycle', 'Current plan', 'Final date of previous complete calendar month', 'Active subscriptions; annual cycles divided by 12'),
      question('SUB2', 'How many active subscriptions did each plan have last month end?', 'Distinct active subscription identities', 'Current plan', 'Final date of previous complete calendar month', 'Active snapshot population; not distinct customers'),
      question('SUB3', 'What was churn last month?', 'unspecified: subscription or revenue churn', 'Overall total', 'Previous complete calendar month; opening cohort definition unspecified', 'Cancellation and reactivation policy unspecified'),
    ],
    answers: [
      answer('unsupported', 'MRR sums full annual billing amounts without dividing them by 12. MRR and ARR are also excluded from the returned AI schema.',
        'Annual subscriptions could be overstated by a factor of 12 in MRR, and ARR inherits that error. Schema-driven experiences may not offer the intended measures.',
        'Normalize billing cycles in MRR, revise the contradictory instruction, and review inclusion of the approved MRR and ARR measures in the AI schema.',
        'Use a trusted example containing both monthly and annual subscriptions; compare normalized plan totals and derived ARR, then test in the intended AI experience.',
        ['MRR uses final-date SUM without cycle normalization; ARR multiplies it by 12.', 'Plan Name through Subscription Plan.', 'LASTDATE via Subscription Date; previous month-end.', 'Active snapshots; Monthly and Annual require distinct conversion.'],
        ['Subscription Snapshot[MRR USD]', 'Subscription Snapshot[ARR USD]', 'Subscription Snapshot[Billing Cycle]', 'Returned AI schema (may be unsupported)', 'Returned model AI instructions']),
      answer('mapped', 'Active Subscriptions counts distinct subscription IDs at the final selected date, with a plan breakdown.',
        'This appears to support subscription counts without confusing them with the number of customers.',
        'Test month-end plan totals and confirm that the snapshot contains the full active population.',
        'Reconcile with the active subscription register, including multiple subscriptions for one customer and missing snapshot dates.',
        ['Active Subscriptions applies DISTINCTCOUNT at LASTDATE.', 'Current Plan Name through Subscription Plan.', 'Final selected date via Subscription Date.', 'Active population only; customer count is not represented.'],
        ['Subscription Snapshot[Active Subscriptions]', 'Subscription Snapshot[Subscription ID]', 'Subscription Plan', 'Subscription Date']),
      answer('needs clarification', 'Churn could mean lost subscriptions or lost recurring revenue, and the opening population and cancellation rules are not defined.',
        'The existing percentage divides cancellation flags by current snapshot rows, which does not establish a proper opening-cohort churn rate.',
        'Agree on subscription or revenue churn, the opening cohort and reactivation rules, then obtain complete cancellation/cohort evidence before implementing a measure.',
        'Compare an approved month with opening-population and cancellation records, including subscriptions that disappeared before month end.',
        ['Churn % divides flagged rows by current rows; intended business metric unspecified.', 'Overall total requested.', 'Month boundaries and opening cohort need approval.', 'Missing cancellation events and reactivation policy cannot be inferred.'],
        ['Subscription Snapshot[Churn %]', 'Subscription Snapshot[Cancelled Flag]', 'Subscription Snapshot', 'context']),
    ],
    observations: {
      'grain-and-roles': ['Subscription Snapshot is active subscription/month-end grain. Date and Plan are dimensions. Billing amounts have monthly or annual cycles; cancellation flags on active rows are not complete event history.', ['Subscription Snapshot', 'Date', 'Plan', 'Subscription Snapshot[Billing Cycle]']],
      'filter-paths': ['Two active single-direction many-to-one relationships support date and plan filtering. No customer dimension or opening-cohort/cancellation-event table is captured.', ['Subscription Date', 'Subscription Plan', 'Subscription Snapshot']],
      'dates-and-sorting': ['Calendar and Month sort references are valid. MRR and Active Subscriptions restrict to LASTDATE; Churn % has no equivalent closing-date or opening-cohort logic. Final-day completeness is untested.', ['Date[Calendar]', 'Date[Month]', 'Subscription Snapshot[MRR USD]', 'Subscription Snapshot[Active Subscriptions]', 'Subscription Snapshot[Churn %]']],
      'measure-aggregation': ['All four expressions were read. MRR sums billing-cycle amounts without normalization, ARR inherits MRR, active count uses distinct IDs at final date, and churn divides flag-true rows by current rows rather than an approved opening cohort.', ['Subscription Snapshot[MRR USD]', 'Subscription Snapshot[ARR USD]', 'Subscription Snapshot[Active Subscriptions]', 'Subscription Snapshot[Churn %]']],
      'units-and-formats': ['Currency measures use dollar formats and churn uses percentage. Annual-cycle amounts are USD but not monthly USD; unit normalization is missing despite appropriate display formats.', ['Subscription Snapshot[Billing Amount USD]', 'Subscription Snapshot[Billing Cycle]', 'Subscription Snapshot[MRR USD]', 'Subscription Snapshot[ARR USD]']],
      'vocabulary-and-ambiguity': ['Instructions distinguish subscriptions from customers and ask to clarify churn. MRR and ARR have specific recurring-revenue semantics, not cash receipts.', ['Returned model AI instructions', 'Subscription Snapshot[Active Subscriptions]', 'Subscription Snapshot[Churn %]']],
      'meaning-and-consistency': ['MRR description claims annual normalization absent from the expression. Churn description repeats its name without defining numerator, denominator or eligibility.', ['Subscription Snapshot[MRR USD]', 'Subscription Snapshot[Churn %]', 'Subscription Snapshot[Billing Amount USD]']],
      'metric-and-date-routing': ['Instructions correctly require final snapshots for recurring revenue but incorrectly state every billing amount is monthly. Churn clarification is appropriate.', ['Returned model AI instructions', 'Subscription Snapshot[Billing Cycle]', 'Subscription Snapshot[MRR USD]']],
      'model-contradictions': ['The instruction to avoid annual normalization contradicts billing-cycle descriptions and the MRR measure description. Returned schema hides the intended MRR/ARR measures.', ['Returned model AI instructions', 'Subscription Snapshot[MRR USD]', 'Returned AI schema (may be unsupported)']],
    },
    changes: [
      ['architecture', 'Normalize annual billing before calculating MRR and ARR', 'MRR sums annual and monthly cycle amounts as if both were monthly; ARR compounds the error.', 'Normalize each billing cycle to monthly USD at the final snapshot before deriving ARR. Confirm discounts and billing policies with the owner.', ['Subscription Snapshot[MRR USD]', 'Subscription Snapshot[ARR USD]', 'Subscription Snapshot[Billing Cycle]'], undefined, 'dax'],
      ['descriptions', 'Define the churn metric before documenting it', 'The description repeats Churn %, and the expression uses current snapshot rows rather than an approved cohort.', 'Agree on subscription or revenue churn, opening population, events and reactivation treatment. Document the approved formula only after source coverage is established.', ['Subscription Snapshot[Churn %]', 'Subscription Snapshot[Cancelled Flag]', 'context']],
      ['instructions', 'Correct billing-cycle guidance', 'Instructions say annual values are already monthly, contrary to captured input definitions.', 'Explain cycle normalization and retain the distinction between recurring revenue, cash receipts, subscriptions and customers.', ['Returned model AI instructions', 'Subscription Snapshot[Billing Cycle]'], INSTRUCTIONS],
      ['schema', 'Review the excluded recurring-revenue measures', 'Returned AI schema hides MRR and ARR even though MRR is an intended question metric.', 'After approving the corrected calculations, include the appropriate explicit measures for schema-driven experiences and test the actual scope. Do not expose all raw inputs.', ['Returned AI schema (may be unsupported)', 'Subscription Snapshot[MRR USD]', 'Subscription Snapshot[ARR USD]'], AI_SCHEMA],
    ],
  };
}

const definitions = [finance, workforce, subscriptions];
export function scenariosFrom(builders) {
  return builders.map(build => {
    const s = build();
    return {
      slug: s.slug, name: s.name, questions: s.questions,
      parts: {
        'model.bim': JSON.stringify({ name: s.name, compatibilityLevel: 1604, model: { culture: 'en-US', tables: s.tables, relationships: s.relationships } }, null, 2),
        'Copilot/schema.json': JSON.stringify({
          $schema: 'https://developer.microsoft.com/json-schemas/fabric/item/semanticModel/copilot/schema/1.0.0/schema.json',
          tables: s.tables.map(t => ({ name: t.name, visibility: 'Visible',
            columns: t.columns.map(c => ({ name: c.name, visibility: c.isHidden ? 'Hidden' : 'Visible' })),
            measures: (t.measures ?? []).map(m => ({ name: m.name, visibility: s.hiddenSchemaMeasures?.includes(m.name) ? 'Hidden' : 'Visible' })) })),
        }, null, 2),
        'Copilot/Instructions/instructions.md': s.instructions,
      },
      expectations: {
        expectedAutomatedIssueIds: s.expectedAutomatedIssueIds ?? { finance: ['SM-AI-701'], workforce: [], subscriptions: ['SM-AI-704'] }[s.slug],
        questionStatuses: s.answers.map(a => a.status), recommendations: s.changes.length,
      },
    };
  });
}

export function portfolioScenarios() { return scenariosFrom(definitions); }

export function reviewScenario(model, questions, builders) {
  const scenarios = scenariosFrom(builders);
  const index = scenarios.findIndex(s => s.name === model.name);
  if (index < 0) throw new Error('Unknown synthetic portfolio model.');
  const scenario = scenarios[index];
  if (model.source !== 'Bundled synthetic fixture; no tenant connection or scan'
    || !isDeepStrictEqual(questions, scenario.questions)
    || !isDeepStrictEqual(model.reviewEvidence.map(({ source, ...e }) => e),
      assess(normalizeModel(scenario.parts)).reviewEvidence.map(({ source, ...e }) => e))) {
    throw new Error('Portfolio review requires the exact fictional snapshot and questions.');
  }
  const s = builders[index]();
  const refs = names => names.map(name => {
    if (name === 'context') return name;
    const found = model.reviewEvidence.filter(e => e.name === name);
    if (found.length !== 1) throw new Error(`Missing or ambiguous portfolio evidence: ${name}`);
    return found[0].ref;
  });
  const obs = (topicId, detail, names, status = 'reviewed') => ({ topicId, status, detail, evidenceRefs: refs(names) });
  const topics = {
    context: [obs('question-coverage', s.answers.map((a, i) => `${s.questions[i].id}: ${a.explanation.summary}`).join(' '), ['context', s.fact])],
    architecture: ['grain-and-roles', 'filter-paths', 'dates-and-sorting', 'measure-aggregation', 'units-and-formats']
      .map(topic => obs(topic, ...s.observations[topic])),
    naming: [obs('vocabulary-and-ambiguity', ...s.observations['vocabulary-and-ambiguity'])],
    descriptions: [
      obs('meaning-and-consistency', ...s.observations['meaning-and-consistency']),
      obs('calculation-item-guidance', 'The captured table inventory contains no calculation groups or items; there are no calculation-item descriptions to inspect in this snapshot.', s.tables.map(t => t.name)),
    ],
    instructions: ['metric-and-date-routing', 'model-contradictions'].map(topic => obs(topic, ...s.observations[topic])),
    schema: [
      obs('question-scope', s.observations['question-scope']?.[0] ?? (s.slug === 'subscriptions'
        ? 'Returned schema includes count and churn measures but hides MRR and ARR despite the supplied MRR question; schema-driven question scope needs review after correcting calculations.'
        : 'Returned schema includes the explicit measures and visible date/grouping fields for supplied questions. Hidden keys and raw numeric inputs are not directly selected; schema presence does not establish metric quality.'),
      s.observations['question-scope']?.[1] ?? ['Returned AI schema (may be unsupported)', s.fact, s.dimension]),
      obs('dependency-limitations', 'No resolved dependency graph or effective runtime schema selection was captured. Hidden keys and measure inputs may still support calculations; do not expose them just to silence missing evidence.', [], 'unavailable'),
    ],
    answers: [obs('available-answer-evidence', 'No Verified Answer triggers, visuals or answer content were returned. Supplied questions are candidates, not existing approved answers.', [], 'unavailable')],
    validation: [obs('review-boundaries', 'Fictional metadata only: no rows, connections or partitions. No tenant access, refresh validation, effective-user security, data profiling, licensing check, DAX execution or AI answers were tested.', ['context'], 'requires owner validation')],
  };
  return {
    id: model.id, workspaceId: model.workspaceId,
    areas: AREAS.map(area => {
      const recommendations = s.changes.filter(([id]) => id === area.id).map(([, title, reason, change, names, url, category]) => ({
        title, reason, recommendation: change, evidenceRefs: refs(names), documentationUrl: url ?? OPTIMIZE,
        category: category ?? (['architecture', 'naming'].includes(area.id) ? 'semantic-model' : 'ai-readiness'),
      }));
      return { areaId: area.id, status: area.id === 'answers' ? 'unavailable' : area.id === 'validation' ? 'requires owner validation'
        : recommendations.length ? 'reviewed with recommendations' : 'reviewed without recommendations',
      detail: topics[area.id].map(o => o.detail).join(' '), observations: topics[area.id], recommendations };
    }),
    questionCoverage: s.answers.map((a, i) => ({
      questionId: s.questions[i].id, status: a.status, detail: a.explanation.summary,
      explanation: a.explanation, evidenceRefs: refs([...a.names, 'context']),
      mapping: Object.fromEntries(['metric', 'grouping', 'dateBasis', 'filters'].map((key, index) => [key, a.mapping[index]])),
    })),
  };
}

export function portfolioModelReview(model, questions) {
  return reviewScenario(model, questions, definitions);
}
