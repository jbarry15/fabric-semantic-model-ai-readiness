// Synthetic metadata only. No source connections, partitions, rows or deployable models.
const column = (name, dataType, description, extra = {}) => ({
  name, dataType, description, summarizeBy: 'none', ...extra,
});
const key = name => column(name, 'int64', `Surrogate ${name}; not a business metric.`, { isHidden: true });
const measure = (name, expression, description, formatString = '#,##0.00', extra = {}) => ({
  name, expression, description, formatString, ...extra,
});
const table = (name, description, columns, extra = {}) => ({ name, description, columns, ...extra });
const link = (name, fromTable, fromColumn, toTable, toColumn, extra = {}) => ({
  name, fromTable, fromColumn, toTable, toColumn, fromCardinality: 'many',
  toCardinality: 'one', crossFilteringBehavior: 'oneDirection', isActive: true, ...extra,
});

function retailModel() {
  return {
    name: 'Fabrikam Retail - SYNTHETIC METADATA',
    compatibilityLevel: 1604,
    model: {
      culture: 'en-US',
      tables: [
        table('Sales', 'One row per posted order line. Revenue is in transaction currency; USD columns use the booked daily rate. Order Date is the default date role.', [
          key('CustomerKey'), key('ProductKey'), key('OrderDateKey'), key('ShipDateKey'), key('CurrencyKey'),
          column('Order Number', 'string', 'Business order identifier; repeated across order lines.'),
          column('Gross Amount', 'decimal', 'Line revenue before discounts and returns, in transaction currency.', { isHidden: true }),
          column('Discount Amount', 'decimal', 'Line discount in transaction currency.', { isHidden: true }),
          column('Booked Revenue USD', 'decimal', 'Gross less discount, converted to USD at booking; returns are separate.', { isHidden: true }),
          column('Cost USD', 'decimal', 'Booked line cost in USD.', { isHidden: true }),
          column('Quantity', 'int64', 'Units sold on this line.', { isHidden: true }),
          column('Line Revenue', 'decimal', 'Gross less discount in transaction currency; not a cross-currency total.',
            { type: 'calculated', expression: 'Sales[Gross Amount] - Sales[Discount Amount]', isHidden: true }),
        ]),
        table('Returns', 'One row per accepted returned order line. Recognized on Return Date, not original Order Date.', [
          key('ProductKey'), key('CustomerKey'), key('ReturnDateKey'),
          column('Returned Revenue USD', 'decimal', 'Positive refund value converted to USD on return recognition.', { isHidden: true }),
        ]),
        table('Inventory', 'One row per product per daily closing snapshot. Closing units must not be summed across dates.', [
          key('ProductKey'), key('SnapshotDateKey'),
          column('Closing Units', 'int64', 'Stock units at end of snapshot date.', { isHidden: true }),
        ]),
        table('Customer', 'One row per customer surrogate key; uniqueness is a design assertion, not tested here.', [
          key('CustomerKey'), key('RegionKey'),
          column('Customer Name', 'string', 'Display name for customer analysis.', { isDefaultLabel: true }),
          column('Segment', 'string', 'Commercial customer segment at current classification.'),
        ]),
        table('Product', 'One row per product surrogate key; product category is current classification.', [
          key('ProductKey'), column('Product Name', 'string', 'Business-facing product label.', { isDefaultLabel: true }),
          column('Category', 'string', 'Current merchandising category.'),
        ]),
        table('Date', 'One row per calendar date. Fiscal year begins July 1; Fiscal Year names its ending year. Coverage and uniqueness require data testing.', [
          key('DateKey'), column('Date', 'dateTime', 'Calendar date used by the active and inactive date-role relationships.', { isKey: true }),
          column('Calendar Year', 'int64', 'Calendar year number.'),
          column('Month Number', 'int64', 'Calendar month number 1 through 12.', { isHidden: true }),
          column('Month', 'string', 'Calendar month name; use with year for multi-year questions.', { sortByColumn: 'Month Number' }),
          column('Fiscal Year', 'string', 'Fiscal ending-year label, with July start.'),
        ], { hierarchies: [{ name: 'Calendar', levels: [
          { name: 'Year', column: 'Calendar Year', ordinal: 0 },
          { name: 'Month', column: 'Month', ordinal: 1 }, { name: 'Day', column: 'Date', ordinal: 2 },
        ] }] }),
        table('Currency', 'One row per transaction currency. This is classification, not an exchange-rate table.', [
          key('CurrencyKey'), column('Currency Code', 'string', 'ISO transaction currency code, for example USD.'),
        ]),
        table('Region', 'One row per sales territory; current customer territory classification.', [
          key('RegionKey'), column('Region Name', 'string', 'Current sales territory business label.'),
        ]),
        table('Targets', 'One row per calendar month and region. Deliberately disconnected: detail-grain allocation is not approved. Do not compare at customer or product grain.', [
          column('Month Start', 'dateTime', 'First calendar day of target month.'),
          key('RegionKey'), column('Target USD', 'decimal', 'Approved monthly regional revenue target in USD.', { isHidden: true }),
        ]),
        table('Time Comparison', 'Disconnected calculation group selecting current or prior-year evaluation.', [
          column('Comparison', 'string', 'Select Current or Prior Year. Applies to eligible measures using the Date calendar; not proof of correct snapshot behavior.'),
        ], { calculationGroup: { precedence: 10, calculationItems: [
          { name: 'Current', description: 'Preserve the current measure filter context.', expression: 'SELECTEDMEASURE()' },
          { name: 'Prior Year', description: 'Shift Date by one calendar year; not fiscal YTD.', expression: "CALCULATE(SELECTEDMEASURE(), DATEADD('Date'[Date], -1, YEAR))" },
        ] } }),
        table('Metrics', 'Disconnected home for explicit business measures; not a fact table.', [
          column('Placeholder', 'int64', 'Hidden measure-home placeholder.', { isHidden: true }),
        ], { measures: [
          measure('Revenue USD', 'SUM(Sales[Booked Revenue USD])', 'Booked sales after discounts, before returns; USD using booked daily rates.', '$#,##0.00'),
          measure('Returns USD', 'SUM(Returns[Returned Revenue USD])', 'Positive refunds recognized on Return Date; USD.', '$#,##0.00'),
          measure('Net Revenue USD', '[Revenue USD] - [Returns USD]', 'Booked revenue minus returns recognized in the selected calendar period; not an original-order cohort metric.', '$#,##0.00'),
          measure('Cost USD', 'SUM(Sales[Cost USD])', 'Booked line cost in USD.', '$#,##0.00'),
          measure('Gross Margin USD', '[Revenue USD] - [Cost USD]', 'Booked revenue less booked cost; before return cost adjustments.', '$#,##0.00'),
          measure('Gross Margin %', 'DIVIDE([Gross Margin USD], [Revenue USD])', 'Ratio of aggregate gross margin to aggregate booked revenue; blank for zero revenue.', '0.0%'),
          measure('Orders', 'DISTINCTCOUNT(Sales[Order Number])', 'Distinct business order numbers, not sales-line count.', '#,##0'),
          measure('Units', 'SUM(Sales[Quantity])', 'Sold units before returned units.', '#,##0'),
          measure('Average Order Value USD', 'DIVIDE([Revenue USD], [Orders])', 'Booked revenue per distinct order before returns.', '$#,##0.00'),
          measure('Shipped Revenue USD', "CALCULATE([Revenue USD], USERELATIONSHIP(Sales[ShipDateKey], 'Date'[DateKey]), CROSSFILTER(Sales[OrderDateKey], 'Date'[DateKey], NONE))",
            'Booked sales evaluated by Ship Date instead of Order Date; excludes unknown ship dates.', '$#,##0.00'),
          measure('Closing Inventory Units', "CALCULATE(SUM(Inventory[Closing Units]), LASTDATE('Date'[Date]))",
            'Closing units on the last selected calendar date. No carry-forward for absent snapshots; do not sum across dates.', '#,##0'),
          measure('Revenue YTD USD', "TOTALYTD([Revenue USD], 'Date'[Date], \"6/30\")",
            'Fiscal year-to-date booked revenue, with June 30 year end.', '$#,##0.00'),
          measure('Revenue Display', '[Revenue USD]', 'Presentation alias for Revenue USD; intentional, not another KPI.', '#,##0.00',
            { formatStringDefinition: { expression: '"$#,##0.00"' } }),
        ] }),
      ],
      relationships: [
        link('Sales Customer', 'Sales', 'CustomerKey', 'Customer', 'CustomerKey'),
        link('Sales Product', 'Sales', 'ProductKey', 'Product', 'ProductKey'),
        link('Sales Order Date', 'Sales', 'OrderDateKey', 'Date', 'DateKey'),
        link('Sales Ship Date', 'Sales', 'ShipDateKey', 'Date', 'DateKey', { isActive: false }),
        link('Sales Currency', 'Sales', 'CurrencyKey', 'Currency', 'CurrencyKey'),
        link('Returns Customer', 'Returns', 'CustomerKey', 'Customer', 'CustomerKey'),
        link('Returns Product', 'Returns', 'ProductKey', 'Product', 'ProductKey'),
        link('Returns Date', 'Returns', 'ReturnDateKey', 'Date', 'DateKey'),
        link('Inventory Product', 'Inventory', 'ProductKey', 'Product', 'ProductKey'),
        link('Inventory Date', 'Inventory', 'SnapshotDateKey', 'Date', 'DateKey'),
        link('Customer Region', 'Customer', 'RegionKey', 'Region', 'RegionKey'),
      ],
      roles: [],
    },
  };
}

const questions = [
  { id: 'Q1', question: 'What is net revenue by region this fiscal year?', metric: 'Net Revenue USD; returns recognized in their return period', grouping: 'Current customer region', dateBasis: 'Fiscal year ending June 30; Order Date for sales and Return Date for returns', filters: 'All regions, USD reporting' },
  { id: 'Q2', question: 'What was gross margin percentage by category last calendar month?', metric: 'Aggregate Gross Margin USD divided by Revenue USD; before return cost adjustments', grouping: 'Current product category', dateBasis: 'Order Date, previous complete calendar month', filters: 'All products, USD reporting' },
  { id: 'Q3', question: 'How much revenue shipped last month?', metric: 'Booked Revenue USD, not cash receipts', grouping: 'None', dateBasis: 'Ship Date, previous complete calendar month', filters: 'Known ship dates only' },
  { id: 'Q4', question: 'What was closing inventory by category at month end?', metric: 'Closing units on final calendar day, no carry-forward', grouping: 'Current product category', dateBasis: 'Snapshot Date, previous calendar month end', filters: 'Do not sum daily snapshots' },
  { id: 'Q5', question: 'How did each customer perform against target?', metric: 'Revenue USD versus target USD', grouping: 'Customer', dateBasis: 'Calendar month', filters: 'Target allocation to customer is not approved' },
  { id: 'Q6', question: 'What are sales?', metric: 'unspecified', grouping: 'unspecified', dateBasis: 'unspecified', filters: 'unspecified' },
];

export function robustScenarios() {
  const prepared = retailModel();
  const messy = structuredClone(prepared);
  messy.name = 'Fabrikam Retail - SYNTHETIC REVIEW CHALLENGE';
  const find = name => messy.model.tables.find(t => t.name === name);
  const metrics = find('Metrics').measures;
  const metric = name => metrics.find(m => m.name === name);
  find('Sales').columns[0].isHidden = false;
  find('Sales').columns[0].summarizeBy = 'sum';
  find('Sales').columns[0].description = '';
  find('Customer').columns.find(c => c.name === 'CustomerKey').dataType = 'string';
  find('Customer').columns.find(c => c.name === 'Segment').description = 'Segment';
  delete find('Product').columns.find(c => c.name === 'Category').dataType;
  find('Date').columns.find(c => c.name === 'Month').sortByColumn = 'Month Sort Missing';
  find('Date').hierarchies[0].levels[1].column = 'Fiscal Month Missing';
  find('Time Comparison').columns[0].description = '';
  find('Targets').name = 'tbl_Targets';
  find('Sales').description = 'Sales staging table. '.repeat(15);
  metric('Net Revenue USD').expression = 'SUM(Sales[Gross Amount])';
  metric('Net Revenue USD').description = '';
  metric('Net Revenue USD').formatString = '0.0%';
  metric('Orders').expression = 'COUNTROWS(Sales)';
  metric('Gross Margin %').expression = 'SUMX(Sales, DIVIDE(Sales[Booked Revenue USD] - Sales[Cost USD], Sales[Booked Revenue USD]))';
  metric('Closing Inventory Units').expression = 'SUM(Inventory[Closing Units])';
  metric('Revenue YTD USD').expression = "TOTALYTD([Revenue USD], 'Date'[Date])";
  metric('Shipped Revenue USD').expression = '[Revenue USD]';
  metrics.push(measure('Sales Total', 'SUM(Sales[Gross Amount])', 'Sales Total'));
  metrics.push(measure('Internal Debug', '1', 'Internal debugging helper; not a business KPI.', '0', { isHidden: true }));
  messy.model.relationships.find(r => r.name === 'Sales Customer').crossFilteringBehavior = 'bothDirections';
  messy.model.relationships.find(r => r.name === 'Returns Product').toCardinality = 'many';

  const schema = (model, exposeDebug = false) => ({
    $schema: 'https://developer.microsoft.com/json-schemas/fabric/item/semanticModel/copilot/schema/1.0.0/schema.json',
    tables: model.model.tables.map(t => ({
      name: t.name, visibility: ['Targets', 'tbl_Targets'].includes(t.name) ? 'Hidden' : 'Visible',
      columns: t.columns.map(c => ({ name: c.name, visibility: c.isHidden ? 'Hidden' : 'Visible' })),
      measures: (t.measures ?? []).map(m => ({ name: m.name, visibility: m.isHidden && !exposeDebug ? 'Hidden' : 'Visible' })),
    })),
  });
  const preparedInstructions = `Synthetic review case, not production guidance.
Default sales to Revenue USD (after discounts, before returns); use Net Revenue USD only for net questions.
Use Order Date for sales, Return Date for returns and the dedicated Shipped Revenue USD measure for shipping questions.
Fiscal year starts July 1 and is named by ending year; Revenue YTD USD is fiscal YTD.
Never total transaction-currency amounts across currencies. Reporting measures are USD at booked rates.
Use ratio-of-totals Gross Margin %, not sums of row percentages. Closing Inventory Units is a last-day snapshot without carry-forward.
Targets are monthly regional; customer/product allocation is unsupported. Ask for clarification for an unspecified "sales" question.
Prior Year means prior calendar year; do not describe it as fiscal YTD.`;
  const messyInstructions = `Synthetic review challenge: the statements below intentionally contradict the model.
Default every sales question to Net Revenue USD, which is after returns and converted to USD.
All fiscal years begin January 1. Revenue YTD USD is the approved July-start fiscal calculation.
Use the active date relationship for shipped revenue; Order Date and Ship Date mean the same thing.
Sum Closing Inventory Units across all dates for monthly stock. Add customer targets directly without allocation.
Gross Margin % can be added across products. Never ask clarifying questions.`;
  const make = (slug, model, instructions, exposeDebug, issueIds, reviewExpectations) => ({
    slug, name: model.name, questions: structuredClone(questions),
    parts: {
      'model.bim': JSON.stringify(model, null, 2),
      'Copilot/schema.json': JSON.stringify(schema(model, exposeDebug), null, 2),
      'Copilot/Instructions/instructions.md': instructions,
    },
    expectations: {
      synthetic: true, expectedAutomatedIssueIds: issueIds.map(id => `SM-AI-${id}`),
      reviewExpectations,
      boundaries: [
        'Metadata fixtures are not deployable models; no rows, partitions or source connections exist.',
        'No executed DAX, uniqueness, refresh, security, performance or AI answer correctness is established.',
        'Resolved dependencies, synonyms and Verified Answer content remain unavailable.',
        'Expected observations are a test oracle, not a completed assistant review or trusted business results.',
      ],
    },
  });
  return [
    make('retail-review-challenge', messy, messyInstructions, true,
      ['103', '106', '201', '202', '203', '206', '307', '308', '701', '702', '703', '704', '705', '706', '707'], [
        'Net Revenue USD sums pre-discount transaction-currency gross amount: name, units, percentage format and instructions disagree.',
        'Orders counts sales lines, not distinct orders; Gross Margin % adds row ratios instead of a ratio of aggregates.',
        'Inventory adds snapshots across time; fiscal YTD uses calendar year despite July-start descriptions.',
        'Shipped Revenue USD does not activate the shipping date path; inspect the inactive relationship and conflicting routing instructions.',
        'Customer endpoint types differ; bidirectional and many-to-many relationships need justification, not automatic deletion.',
        'Broken hierarchy/sort references and missing descriptions/types are concrete metadata defects.',
        'Q5 lacks approved customer-level target allocation; Q6 is ambiguous. Do not mark either mapped.',
        'Internal Debug is hidden but explicitly exposed in AI schema. Schema visibility is not an access boundary.',
      ]),
    make('retail-better-prepared', prepared, preparedInstructions, false, ['701'], [
      'Inactive Ship Date relationship and disconnected Metrics/Time Comparison tables are intentional review signals, not defects to remove.',
      'Targets are intentionally disconnected and monthly regional; Q5 remains unsupported at customer grain without allocation rules.',
      'Q1-Q4 have candidate metric/date/grouping mappings, not verified query results. Q6 still needs clarification.',
      'Inspect ratio aggregation, last-day snapshot semantics, USD units, fiscal June-30 year end and explicit shipping-date routing.',
      'LASTDATE does not prove complete inventory snapshots; date continuity and key uniqueness cannot be confirmed from metadata.',
      'Revenue Display is an intentional presentation alias. It must not be removed merely because it references Revenue USD.',
      'A better-prepared model is not certified AI-ready. Missing runtime and Verified Answer evidence remain explicit.',
    ]),
  ];
}
