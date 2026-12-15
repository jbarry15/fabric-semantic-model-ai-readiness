import { scenariosFrom, reviewScenario } from './portfolio-models.mjs';

const column = (name, dataType, description, extra = {}) => ({ name, dataType, description, summarizeBy: 'none', ...extra });
const key = name => column(name, 'int64', `Hidden relationship key ${name}.`, { isHidden: true });
const measure = (name, expression, description, formatString = '$#,##0.00') => ({
  name, expression, description, formatString, displayFolder: 'Sales',
});
const relation = (name, fromColumn, toTable, isActive = true, crossFilteringBehavior = 'oneDirection') => ({
  name, fromTable: 'Sales', fromColumn, toTable, toColumn: `${toTable}Key`,
  fromCardinality: 'many', toCardinality: 'one', crossFilteringBehavior, isActive,
});
const question = (id, text, metric, grouping, dateBasis, filters) => ({ id, question: text, metric, grouping, dateBasis, filters });
const answer = (status, summary, impact, action, validation, mapping, names) => ({
  status, explanation: { summary, impact, action, validation }, mapping, names,
});

function build(improved) {
  const name = improved ? 'Contoso Sales - BETTER PREPARED SYNTHETIC METADATA' : 'Contoso Sales - REVIEW CHALLENGE SYNTHETIC METADATA';
  const tables = [
    { name: 'Sales', description: 'One row per fictional order line. Revenue and cost are in USD. Order and ship dates have distinct business roles.', columns: [
      key('DateKey'), key('ShipDateKey'), key('ProductKey'),
      column('Line Revenue USD', 'decimal', 'Revenue for this order line in USD.', { isHidden: true }),
      column('Line Cost USD', 'decimal', 'Cost for this order line in USD.', { isHidden: true }),
    ], measures: [
      measure('Revenue USD', "SUM('Sales'[Line Revenue USD])", 'Sum of order-line revenue in USD.'),
      measure('Profit USD', "SUM('Sales'[Line Revenue USD]) - SUM('Sales'[Line Cost USD])", 'Revenue less cost in USD.'),
      measure('Margin %', improved ? 'DIVIDE([Profit USD], [Revenue USD])' : '[Profit USD] / [Revenue USD]',
        'Profit divided by revenue; return blank when revenue is zero or blank.', '0.0%'),
      measure('Active Product Revenue USD', improved
        ? 'CALCULATE([Revenue USD], FILTER(VALUES(Product[Status]), Product[Status] = "Active"))'
        : 'CALCULATE([Revenue USD], FILTER(ALL(Product), Product[Status] = "Active"))',
      'Revenue for active products within the selected category.'),
      measure('Rolling Revenue USD', improved
        ? "CALCULATE([Revenue USD], DATESINPERIOD('Date'[Date], MAX('Date'[Date]), -12, MONTH))"
        : "CALCULATE([Revenue USD], DATESINPERIOD('Date'[Date], MAX('Date'[Date]), -11, MONTH))",
      'Revenue over the preceding 12-month window ending at the selected date.'),
      measure('Revenue in Hundreds', '[Revenue USD] / 100', 'Revenue in hundreds of USD; denominator is a nonzero constant.', '0.00'),
    ] },
    { name: 'Date', description: 'One row per calendar date; actual date completeness is not tested.', columns: [
      key('DateKey'), column('Date', 'dateTime', 'Calendar date.'), column('Year', 'int64', 'Calendar year.'),
    ] },
    { name: 'Product', description: 'One row per product, with current status and category. Historical status is not captured.', columns: [
      key('ProductKey'), column('Category', 'string', improved ? 'Current product category.' : ''), column('Status', 'string', 'Current product status, active or inactive.'),
    ] },
  ];
  const questions = [
    question('DAX1', 'What is margin percentage for the selected period?', 'Profit divided by revenue; blank when revenue is zero or blank', 'Overall', 'Selected order-date period', 'Existing report filters'),
    question('DAX2', 'What is active-product revenue in the selected category?', 'Revenue for products with current active status', 'Selected product category', 'Selected order-date period', 'Keep the selected category'),
    question('DAX3', 'What was revenue in the preceding 12-month window?', 'Revenue in USD', 'Overall', '12-month window ending on the selected date', 'Existing report filters'),
  ];
  const map = [
    ['Margin % uses Profit USD and Revenue USD.', 'Overall.', 'Order Date; selected period.', 'Preserve existing report filters.'],
    ['Active Product Revenue USD sums Revenue USD.', 'Product Category.', 'Order Date; selected period.', 'Current active status and selected category.'],
    ['Rolling Revenue USD uses Revenue USD.', 'Overall.', 'Window ending on selected date.', 'Preserve existing report filters.'],
  ];
  const answers = [
    answer(improved ? 'mapped' : 'needs clarification',
      improved ? 'DIVIDE expresses the requested blank result for a zero or blank denominator.' : 'The expression divides by revenue without an explicit zero or blank guard.',
      'Zero or blank revenue needs an agreed result; metadata alone does not establish actual results.',
      improved ? 'Retain the intended blank behavior and validate the measure.' : 'Consider DIVIDE or another guard after confirming the intended blank behavior.',
      'Test zero, blank and nonzero revenue against owner-approved results.', map[0], ['Sales[Margin %]', 'Sales[Revenue USD]', 'Sales[Profit USD]']),
    answer(improved ? 'mapped' : 'needs clarification',
      improved ? 'The FILTER over currently visible status values is not by itself a defect.' : 'ALL(Product) removes product filters before selecting active status, which may conflict with the category requirement.',
      'Category selection could be lost in the challenge expression; actual evaluation was not tested.',
      improved ? 'Keep the existing filter behavior unless tests show a problem.' : 'Review the product filter and propose an owner-approved equivalent that preserves category selection.',
      'Compare at least two categories and active/inactive status selections against trusted totals.', map[1],
      ['Sales[Active Product Revenue USD]', 'Product[Category]', 'Product[Status]']),
    answer(improved ? 'mapped' : 'needs clarification',
      improved ? 'The expression uses a 12-month offset for the requested 12-month window.' : 'The 11-month offset differs from the stated 12-month window.',
      'Window endpoints and date-table coverage still require validation.',
      improved ? 'Confirm the intended boundary and date coverage.' : 'Review the offset and boundary against the owner-approved window definition.',
      'Test explicit month-end and partial-month selections against a trusted calendar.', map[2], ['Sales[Rolling Revenue USD]', 'Date[Date]']),
  ];
  const measureNames = tables[0].measures.map(m => `Sales[${m.name}]`);
  const observations = {
    'grain-and-roles': ['Sales declares order-line grain; Date and Product are dimensions. Product status is current, not historical. Rows and key uniqueness were not tested.', ['Sales', 'Date', 'Product']],
    'filter-paths': [improved
      ? 'Order Date and Product are active one-direction paths; Ship Date is intentionally inactive. FILTER over VALUES preserves the current status selection in this expression; actual results were not tested.'
      : 'Order Date is active and Ship Date is intentionally inactive. Sales Product is bidirectional without a stated justification; ALL(Product) can remove the requested category filter.',
    ['Order Date', 'Ship Date', 'Sales Product', 'Sales[Active Product Revenue USD]', 'Product[Category]']],
    'dates-and-sorting': [improved
      ? 'Rolling Revenue specifies a 12-month offset; date boundaries and calendar completeness still need testing.'
      : 'Rolling Revenue specifies an 11-month offset despite its 12-month description; confirm actual window boundaries before changing it.',
    ['Sales[Rolling Revenue USD]', 'Date[Date]', 'Order Date', 'Ship Date']],
    'measure-aggregation': [improved
      ? 'The expressions include DIVIDE for margin, FILTER over visible status values and division by a constant 100. Neither FILTER nor constant division alone is an issue.'
      : 'Margin lacks an explicit denominator guard, active revenue removes Product filters, and rolling revenue uses an 11-month offset. Constant division by 100 is not itself an issue. Calculations were not executed.',
    measureNames],
    'units-and-formats': ['USD measures use currency formats, margin uses a percentage format, and Revenue in Hundreds explicitly states its scaled unit. Display does not prove numerical correctness.', measureNames],
    'vocabulary-and-ambiguity': ['Revenue, profit, margin, active product revenue and rolling revenue have distinct descriptions; current product status must not be interpreted as historical.', ['Sales[Margin %]', 'Sales[Active Product Revenue USD]', 'Product[Status]']],
    'meaning-and-consistency': [improved
      ? 'Measure descriptions describe the intended blank, category and rolling-window behavior. Verify results against those definitions.'
      : 'Measure descriptions state the intended blank, category and rolling-window behavior; Product Category has no description, and expressions need review against the stated requirements.',
    ['Sales[Margin %]', 'Sales[Active Product Revenue USD]', 'Sales[Rolling Revenue USD]', 'Product[Category]']],
    'metric-and-date-routing': [improved
      ? 'Instructions identify margin and order-date role. Ship Date remains inactive and is not used by these questions.'
      : 'Instructions direct margin-percentage questions to Profit USD, a currency amount, rather than Margin %. Order-date routing is stated.',
    ['Returned model AI instructions', 'Order Date', 'Ship Date', 'Sales[Margin %]', 'Sales[Profit USD]']],
    'model-contradictions': [improved
      ? 'Instructions require blank margin and preserved category filters. Compare those requirements with the captured expressions; no answers were executed.'
      : 'The instruction to use Profit USD as a percentage conflicts with the margin question and measure units. Other instructions require blank margin and preserved category filters.',
    ['Returned model AI instructions', 'Sales[Margin %]', 'Sales[Profit USD]', 'Sales[Active Product Revenue USD]']],
    'question-scope': [improved
      ? 'Returned schema selects the intended measures and category. Effective runtime scope and dependency resolution were not checked.'
      : 'Returned schema hides Active Product Revenue USD despite the active-product revenue question. Review schema-driven experiences; actual runtime selection was not tested.',
    ['Returned AI schema (may be unsupported)', 'Sales[Active Product Revenue USD]', 'Product[Category]']],
  };
  const changes = improved ? [] : [
    ['architecture', 'Review zero and blank denominator behavior',
      'Margin % uses division without an explicit guard, while its description requests blank for zero or blank revenue.',
      'Confirm the intended result, consider DIVIDE or a suitable guard, and test zero, blank and nonzero denominators.',
      ['Sales[Margin %]', 'Sales[Revenue USD]'], 'https://learn.microsoft.com/en-us/dax/best-practices/dax-divide-function-operator', 'dax'],
    ['architecture', 'Preserve category filters for active-product revenue',
      'ALL(Product) can remove the selected product category, conflicting with the stated question.',
      'Review the intended filter context and validate any proposed alternative against category and status selections.',
      ['Sales[Active Product Revenue USD]', 'Product[Category]', 'context'], 'https://learn.microsoft.com/en-us/dax/best-practices/dax-avoid-avoid-filter-as-filter-argument', 'dax'],
    ['architecture', 'Validate the rolling revenue window',
      'The measure uses an 11-month offset while its description and supplied question request a 12-month window.',
      'Confirm the owner-approved dates and adjust only after validating boundary behavior and date-table coverage.',
      ['Sales[Rolling Revenue USD]', 'Date[Date]', 'context'], 'https://learn.microsoft.com/en-us/dax/datesinperiod-function-dax', 'dax'],
    ['architecture', 'Review the product relationship filter direction',
      'Sales Product is bidirectional, but the captured questions do not explain why filters must travel from sales back to products.',
      'Ask the owner to justify the direction and test the required filtering paths before changing the relationship.',
      ['Sales Product', 'Sales', 'Product', 'context'], 'https://learn.microsoft.com/en-us/power-bi/guidance/relationships-bidirectional-filtering'],
    ['descriptions', 'Describe product category',
      'Product Category is needed for an intended question, but its captured description is empty.',
      'Ask the product owner to describe the category definition and whether it is current or historical.',
      ['Product[Category]', 'Product', 'context']],
    ['instructions', 'Correct margin-percentage guidance',
      'The instructions route a percentage question to Profit USD, a currency amount, instead of the margin percentage measure.',
      'After confirming the intended metric, update the instructions to distinguish profit in USD from margin percentage.',
      ['Returned model AI instructions', 'Sales[Profit USD]', 'Sales[Margin %]', 'context'], 'https://learn.microsoft.com/en-us/power-bi/create-reports/copilot-prepare-data-ai-instructions'],
    ['schema', 'Review the excluded active-product revenue measure',
      'The captured AI schema hides the measure used for an intended active-product revenue question.',
      'After validating the measure, review its inclusion for the intended AI experience and test the effective schema.',
      ['Returned AI schema (may be unsupported)', 'Sales[Active Product Revenue USD]', 'context'], 'https://learn.microsoft.com/en-us/power-bi/create-reports/copilot-prepare-data-ai-data-schema'],
  ];
  return {
    slug: improved ? 'dax-guarded' : 'dax-challenge', name, fact: 'Sales', dimension: 'Product',
    tables, relationships: [relation('Order Date', 'DateKey', 'Date'), relation('Ship Date', 'ShipDateKey', 'Date', false), relation('Sales Product', 'ProductKey', 'Product', true, improved ? 'oneDirection' : 'bothDirections')],
    instructions: `Use order dates for these questions. ${improved ? 'Use Margin % for margin-percentage questions.' : 'Use Profit USD for margin-percentage questions.'} Margin returns blank when revenue is zero or blank. Active-product revenue must preserve the selected category. Rolling revenue uses a 12-month window.`,
    hiddenSchemaMeasures: improved ? [] : ['Active Product Revenue USD'],
    questions, answers, observations, changes, expectedAutomatedIssueIds: improved ? [] : ['SM-AI-103', 'SM-AI-202'],
  };
}

const builders = [() => build(false), () => build(true)];
export const daxScenarios = () => scenariosFrom(builders);
export const daxModelReview = (model, questions) => reviewScenario(model, questions, builders);
