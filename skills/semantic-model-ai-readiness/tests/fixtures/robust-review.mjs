import { isDeepStrictEqual } from 'node:util';
import { robustScenarios } from './robust-models.mjs';
import { normalizeModel } from '../../scripts/lib/model.mjs';
import { assess } from '../../scripts/lib/assess.mjs';
import { OPTIMIZE, AI_SCHEMA, INSTRUCTIONS } from '../../scripts/lib/guidance.mjs';

// Authored assistant review of these exact synthetic snapshots, not a review
// engine. Never reuse these conclusions for a customer model or changed fixture.
export function syntheticReview(report) {
  const scenarios = robustScenarios();
  if (report.models.length !== scenarios.length
    || !isDeepStrictEqual(report.context.questions, scenarios[0].questions)) {
    throw new Error('Saved synthetic review requires the exact two fixture models and questions.');
  }
  const models = scenarios.map((scenario, index) => {
    const model = report.models[index];
    const expected = assess(normalizeModel(scenario.parts));
    if (model.name !== scenario.name
      || model.source !== 'Bundled synthetic fixture; no tenant connection or scan'
      || !isDeepStrictEqual(model.reviewEvidence.map(({ source, ...e }) => e),
        expected.reviewEvidence.map(({ source, ...e }) => e))) {
      throw new Error('Synthetic evidence changed; perform a new assistant review, do not replay this one.');
    }
    const messy = index === 0;
    const refs = names => names.map(name => {
      if (name === 'context') return name;
      const evidence = model.reviewEvidence.filter(e => e.name === name);
      if (evidence.length !== 1) throw new Error(`Synthetic review evidence is absent or ambiguous: ${name}`);
      return evidence[0].ref;
    });
    const observation = (topicId, detail, names, status = 'reviewed') => ({
      topicId, status, detail, evidenceRefs: refs(names),
    });
    const recommendation = (title, names, reason, change, url = OPTIMIZE) => ({
      title, evidenceRefs: refs(names), reason, recommendation: change, documentationUrl: url,
    });
    const modelDesignRecommendations = new Set([
      'Resolve concrete date references and type declarations',
      'Justify relationship exceptions without removing intentional disconnected tables',
    ]);
    const area = (areaId, detail, observations, recommendations = [], status) => ({
      areaId, detail, observations, recommendations: recommendations.map(rec => ({
        ...rec, category: areaId === 'architecture'
          ? modelDesignRecommendations.has(rec.title) ? 'semantic-model' : 'dax'
          : areaId === 'naming' ? 'semantic-model' : 'ai-readiness',
      })),
      status: status ?? (recommendations.length ? 'reviewed with recommendations' : 'reviewed without recommendations'),
    });
    const target = messy ? 'tbl_Targets' : 'Targets';
    const instructions = 'Returned model AI instructions';
    const schema = 'Returned AI schema (may be unsupported)';
    const areas = [
      area('context',
        messy
          ? 'All six supplied questions were mapped. Q1-Q4 have identifiable objects but conflicting calculations or routing; Q5 is unsupported at customer grain and Q6 needs clarification. No query or answer was executed.'
          : 'All six supplied questions were mapped. Q1-Q4 have plausible static support; Q5 is unsupported at customer grain and Q6 needs clarification. Mapped does not mean tested or correct.',
        [observation('question-coverage',
          'Q1 uses net revenue and current region; Q2 uses margin ratio and category; Q3 needs Ship Date; Q4 needs a final-day inventory snapshot. Q5 requests customer targets, while targets are monthly regional and disconnected. Q6 specifies no metric, grouping, date or filters. No trusted numeric results or actual AI responses were supplied.',
          ['context', 'Metrics[Net Revenue USD]', 'Metrics[Gross Margin %]', 'Metrics[Shipped Revenue USD]', 'Metrics[Closing Inventory Units]', target, 'Region[Region Name]', 'Product[Category]'])],
        [
          recommendation('Do not promise customer-level target comparisons',
            [target, `${target}[Month Start]`, `${target}[Target USD]`, 'context'],
            'Q5 requires customer-level targets, but the declared grain is calendar month and region. No customer allocation is approved, no target measure is defined, and no target relationship is captured.',
            'Mark Q5 unsupported for the current model. Ask the owner for a separately approved allocation/design if this becomes a requirement; do not join targets to customers or repeat the regional total for every customer.'),
          recommendation('Clarify the unqualified sales question',
            ['Metrics[Revenue USD]', 'Metrics[Net Revenue USD]', instructions, 'context'],
            messy
              ? 'Q6 leaves every analytical dimension unspecified, while instructions prohibit clarification and force a conflicting Net Revenue USD definition.'
              : 'Q6 leaves every analytical dimension unspecified. Instructions contain both a sales default and a request to clarify unspecified sales questions.',
            'Ask whether sales means booked revenue, net revenue, orders or units; establish date basis, period, grouping and filters. Document when an approved default is sufficient versus when clarification is required.', INSTRUCTIONS),
        ]),
      area('architecture',
        messy
          ? 'Static review found calculation/description contradictions beyond the automated checks, plus relationship and date-reference concerns. Resolve business definitions before changing the model; no DAX was executed.'
          : 'The captured structure and expressions plausibly support Q1-Q4. The inactive shipping relationship and disconnected measure/calculation tables are intentional patterns, not automatic defects. Source data, date configuration and runtime behavior remain unverified.',
        [
          observation('grain-and-roles',
            messy
              ? 'Sales has a repeated staging description rather than a useful grain statement; Order Number nevertheless explicitly repeats across order lines. Returns is accepted-return-line grain, Inventory is product/day grain, and targets are month/region grain. Customer/Product/Date/Region/Currency provide dimensions; Metrics is a measure home and Time Comparison is a calculation group. Disconnected targets cannot support customer allocation.'
              : 'Sales is posted order-line grain, Returns accepted-return-line grain, Inventory product/day closing snapshot grain, and Targets calendar-month/region grain. Customer, Product, Date, Currency and Region are descriptive dimensions. Metrics and Time Comparison are intentionally disconnected; Targets is explicitly disconnected pending approved allocation. Actual grain and key uniqueness were not tested.',
            ['Sales', 'Sales[Order Number]', 'Returns', 'Inventory', target, 'Customer', 'Product', 'Date', 'Currency', 'Region', 'Metrics', 'Time Comparison']),
          observation('filter-paths',
            messy
              ? 'Region -> Customer -> Sales/Returns is a candidate region path; Product -> Sales/Returns/Inventory supports category analysis. Sales Customer is bidirectional and joins int64 to string; Returns Product declares many-to-many despite Product describing one row per key. Date has active Order/Return/Snapshot paths and an inactive Ship path. These declarations require investigation, not an automatic claim of duplicate rows or ambiguous runtime paths.'
              : 'Region -> Customer -> Sales/Returns and Product -> Sales/Returns/Inventory use active one-direction many-to-one declarations. Date filters Sales by Order Date, Returns by Return Date and Inventory by Snapshot Date. Ship Date is inactive and explicitly invoked by Shipped Revenue USD. Customer/Region do not filter Inventory, and Currency filters Sales, not Returns; do not generalize those slicers to all metrics. No runtime filter propagation was tested.',
            ['Customer Region', 'Sales Customer', 'Returns Customer', 'Sales Product', 'Returns Product', 'Inventory Product',
              'Sales Order Date', 'Sales Ship Date', 'Returns Date', 'Inventory Date', 'Sales Currency', 'Sales[CustomerKey]', 'Customer[CustomerKey]']),
          observation('dates-and-sorting',
            messy
              ? 'Date declares a July-start fiscal year, but Revenue YTD USD omits a fiscal year-end argument and therefore uses the documented December-31 default. Month sorts by absent Month Sort Missing; Calendar hierarchy references absent Fiscal Month Missing. Shipped Revenue USD is only [Revenue USD], so it does not explicitly activate the inactive shipping relationship. Calendar has no Quarter level, which is not itself a defect for these questions.'
              : 'Month sorts by Month Number; Calendar levels Year/Month/Day reference present columns. Revenue YTD USD specifies June 30, consistent with Date descriptions. Shipped Revenue USD explicitly invokes ShipDateKey and disables the OrderDateKey path. Prior Year shifts dates by one year and is not labeled fiscal YTD. Date continuity, marked-date-table configuration, locale parsing and unknown ship-date values were not verified.',
            ['Date', 'Date[Month]', 'Date[Month Number]', 'Date[Calendar]', 'Date[Fiscal Year]',
              'Metrics[Revenue YTD USD]', 'Metrics[Shipped Revenue USD]', 'Sales Ship Date', 'Sales Order Date', 'Time Comparison']),
          observation('measure-aggregation',
            messy
              ? 'All 15 measure expressions were read. Revenue USD/Returns USD/Cost USD/Units and Gross Margin USD have plausible declared inputs. Net Revenue USD instead sums transaction-currency gross amount; Gross Margin % sums line ratios; Orders counts sales lines; Average Order Value USD inherits that denominator; Closing Inventory Units sums snapshots across dates. Shipped Revenue USD and Revenue Display share [Revenue USD] text but only the display alias is documented as intentional. Sales Total duplicates gross amount text. Internal Debug is a constant helper. Line Revenue is gross less discount but remains transaction currency.'
              : 'All 13 measure expressions were read. Revenue USD sums booked USD, Returns USD sums return USD, and Net Revenue USD subtracts recognized-period returns. Gross Margin % divides aggregate margin by revenue; Orders uses distinct order numbers and Average Order Value uses that denominator. Units is before returned units. Inventory selects the last date with no carry-forward; shipping explicitly switches date relationships. Revenue Display is an intentional alias with dynamic currency format. Prior Year uses SELECTEDMEASURE across eligible measures; appropriateness for each measure and incomplete periods still needs owner testing.',
            model.reviewEvidence.filter(e => e.kind === 'measure').map(e => e.name)
              .concat(['Sales[Line Revenue]', 'Sales[Order Number]', 'Inventory', 'Time Comparison'])),
          observation('units-and-formats',
            messy
              ? 'Net Revenue USD uses transaction-currency Gross Amount with a percentage format: both USD and ratio presentation contradict the referenced amount. Sales Total has no currency indication. Other monetary measures use dollar formats, ratios percentage and counts whole numbers. Revenue Display has a numeric static format but a literal dollar dynamic format; that is not automatically a format defect. Returns source metadata uses return-recognition conversion, whereas broad instruction wording claims converted net revenue without the calculation implementing it.'
              : 'Money uses dollar formats, margin percentage uses 0.0%, and counts use whole-number formats. Revenue Display has a literal dollar dynamic format in addition to its static numeric fallback. Sales USD uses booked daily rates, while Returned Revenue USD says conversion on return recognition. The instruction claim that all reporting measures use booked rates is too broad for returns/net revenue. Currency conversion itself was not executed or checked against rates.',
            ['Sales[Gross Amount]', 'Sales[Booked Revenue USD]', 'Returns[Returned Revenue USD]', 'Metrics[Net Revenue USD]',
              'Metrics[Gross Margin %]', 'Metrics[Orders]', 'Metrics[Revenue Display]', instructions]),
        ],
        messy ? [
          recommendation('Align Net Revenue USD with the supplied net-revenue definition',
            ['Metrics[Net Revenue USD]', 'Sales[Gross Amount]', 'Metrics[Revenue USD]', 'Metrics[Returns USD]', 'context'],
            'SUM(Sales[Gross Amount]) is before discounts/returns in transaction currency, not the supplied USD net-revenue requirement; the percentage format compounds the mismatch.',
            'Have the owner confirm recognized-period revenue less returns, then recommend the approved USD measure inputs and currency format. Do not repair this with instruction wording alone.'),
          recommendation('Separate order count from sales-line count',
            ['Metrics[Orders]', 'Sales[Order Number]', 'Metrics[Average Order Value USD]'],
            'Orders describes distinct order numbers but uses COUNTROWS(Sales); Average Order Value therefore divides by lines rather than the described business events.',
            'Recommend a distinct business-order count if Order Number is the approved unique identifier across sources; keep a separately named line-count measure when useful and revisit the dependent average.'),
          recommendation('Use the approved aggregate margin ratio',
            ['Metrics[Gross Margin %]', 'Metrics[Gross Margin USD]', 'Metrics[Revenue USD]', 'context'],
            'SUMX adds row-level margin ratios, conflicting with Q2 and the description of aggregate margin divided by aggregate revenue.',
            'Recommend ratio-of-approved-aggregate-measures behavior and retain zero-denominator handling. Do not sum percentages across products or lines.'),
          recommendation('Review closing inventory as a point-in-time balance',
            ['Metrics[Closing Inventory Units]', 'Inventory', 'Inventory[Closing Units]', 'context'],
            'SUM(Inventory[Closing Units]) can add multiple daily snapshots in a month, unlike Q4 and the last-day description.',
            'Recommend a final-selected-date snapshot definition with the supplied no-carry-forward rule. Confirm behavior for absent snapshots rather than assuming blank means zero.'),
          recommendation('Make the fiscal YTD definition consistent',
            ['Metrics[Revenue YTD USD]', 'Date', 'Date[Fiscal Year]', instructions],
            'The Date description says July start and the measure description June 30 year end, but the column-based TOTALYTD expression supplies no year-end date; its default is December 31.',
            'Recommend the owner align the calculation and instructions with the agreed fiscal calendar. Verify date-table prerequisites and locale-specific date syntax separately.',
            'https://learn.microsoft.com/en-us/dax/totalytd-function-dax'),
          recommendation('Route shipped revenue through the intended date role',
            ['Metrics[Shipped Revenue USD]', 'Metrics[Revenue Display]', 'Sales Ship Date', 'Sales Order Date', 'context'],
            'Shipped Revenue USD only references Revenue USD while the Ship Date relationship is inactive. The identical display alias is intentional; the shipping alias does not implement its stated date behavior.',
            'Recommend explicit approved Ship Date evaluation rather than activating every relationship. Keep the display alias if useful, and confirm the treatment of unknown ship dates.',
            'https://learn.microsoft.com/en-us/power-bi/guidance/relationships-active-inactive'),
          recommendation('Resolve concrete date references and type declarations',
            ['Date[Month]', 'Date[Month Number]', 'Date[Calendar]', 'Product[Category]', 'Sales[CustomerKey]', 'Customer[CustomerKey]'],
            'Month points to an absent sort column, a hierarchy level points to an absent column, Category lacks a declared type, and CustomerKey endpoint types differ.',
            'Recommend the intended present columns for sort/hierarchy references and source-aligned types. Confirm source values and key uniqueness separately; declared type differences alone do not prove which side is wrong.'),
          recommendation('Justify relationship exceptions without removing intentional disconnected tables',
            ['Sales Customer', 'Returns Product', 'Product', 'Metrics', 'Time Comparison', target],
            'Bidirectional Sales Customer and many-to-many Returns Product require business justification. Metrics/calculation tables are intentionally disconnected; targets have unapproved detailed allocation.',
            'Recommend owner review of direction/cardinality against the declared grain and required questions. Do not connect every table or automatically change the inactive shipping relationship.',
            'https://learn.microsoft.com/en-us/power-bi/guidance/relationships-active-inactive'),
        ] : []),
      area('naming',
        messy ? 'Business-facing names exist, but several labels contradict expressions and one exposed table retains a technical prefix. Synonyms and usage telemetry were not collected.'
          : 'Names distinguish Revenue, Net Revenue, Returns, Units, Orders, margin percentage and shipping/date roles. No standalone rename recommendation is supported by this scoped vocabulary review.',
        [observation('vocabulary-and-ambiguity',
          messy
            ? 'Net Revenue USD is neither net nor demonstrably USD from its expression; Sales Total is ambiguous relative to Revenue USD and repeats its own name as a description. tbl_Targets is technical-looking but is excluded from the returned AI schema, so its exposure is experience-specific. Customer Name/Product Name are useful labels. Synonyms were not extracted.'
            : 'USD and percentage suffixes communicate units; Orders differs from Units; Net Revenue explicitly differs from pre-return Revenue. Revenue Display is documented as a presentation alias, not a duplicate KPI to delete. Q6 remains ambiguous despite readable names. Customer Name/Product Name are default labels; no linguistic synonym inspection was performed.',
          ['Metrics[Net Revenue USD]', 'Metrics[Revenue USD]', 'Metrics[Orders]', 'Metrics[Units]', 'Metrics[Revenue Display]',
            target, 'Customer[Customer Name]', 'Product[Product Name]', ...(messy ? ['Metrics[Sales Total]'] : [])])],
        messy ? [recommendation('Make ambiguous gross-sales labels explicit',
          ['Metrics[Sales Total]', 'Metrics[Net Revenue USD]', 'Sales[Gross Amount]', target, schema],
          'Sales Total is an unqualified gross transaction-currency sum and Net Revenue USD is mislabeled relative to its expression. tbl_Targets is technical-looking, but the schema already excludes it.',
          'Recommend owner-approved names/descriptions for gross versus net, transaction versus USD amounts. Assess any target-table rename in its actual authoring/consumption context; do not call it exposed to Copilot solely because the table is model-visible.')] : []),
      area('descriptions',
        messy ? 'Descriptions were checked against expressions, not merely for presence. Missing and contradictory definitions materially weaken this example.'
          : 'Descriptions explain grain, monetary treatment, snapshot rules, date roles and calculation items. One FX wording clarification is still needed despite otherwise richer metadata.',
        [
          observation('meaning-and-consistency',
            messy
              ? 'Sales repeats a staging phrase rather than leading with grain/units. CustomerKey and Net Revenue USD are undescribed; Segment and Sales Total repeat names. Orders, Gross Margin %, Shipped Revenue USD, Inventory and YTD descriptions disagree with their changed expressions. Revenue USD excludes returns as stated; Cost/Returns/Units have specific definitions. Correcting text to bless the changed calculations would not meet supplied requirements.'
              : 'Sales/Returns/Inventory/Targets distinguish grain; Customer/Product/Region/Currency describe classification; Date documents fiscal year. Measure descriptions distinguish pre-return revenue, recognized-period net revenue, ratio aggregation, distinct orders, last-day/no-carry-forward inventory, and shipping. Net Revenue wording says selected calendar period while Q1 supplies a fiscal window; this is a filter window, not a proof of calendar-only support. Descriptions do not establish true source values.',
            ['Sales', 'Returns', 'Inventory', target, 'Date', 'Customer[Segment]', 'Sales[CustomerKey]', 'Metrics[Net Revenue USD]',
              'Metrics[Orders]', 'Metrics[Gross Margin %]', 'Metrics[Shipped Revenue USD]', 'Metrics[Closing Inventory Units]', 'Metrics[Revenue YTD USD]']),
          observation('calculation-item-guidance',
            messy
              ? 'Time Comparison contains Current=SELECTEDMEASURE() and Prior Year=DATEADD(...,-1,YEAR), with item descriptions, but Comparison column description is empty. Item metadata captured here does not guarantee every AI experience receives those items.'
              : 'Comparison column lists Current and Prior Year and limits use to eligible Date-calendar measures. Captured item expressions preserve context or shift one year; this is not fiscal YTD. Snapshot, ratio and partial-period combinations are not executed or automatically safe.',
            ['Time Comparison', 'Time Comparison[Comparison]']),
        ],
        messy ? [
          recommendation('Replace filler and conflicting business descriptions',
            ['Sales', 'Sales[CustomerKey]', 'Customer[Segment]', 'Metrics[Net Revenue USD]', 'Metrics[Orders]', 'Metrics[Closing Inventory Units]'],
            'Repeated staging text, missing definitions and descriptions that conflict with expressions leave the business meaning unreliable.',
            'Recommend concise approved definitions beginning with grain, unit, exclusions and preferred use. Reconcile calculations first; do not claim long text is universally ignored by all AI experiences.'),
          recommendation('Describe calculation items on the group column',
            ['Time Comparison', 'Time Comparison[Comparison]'],
            'Current and Prior Year items exist, but Comparison has no description explaining selection or applicability.',
            'Recommend a concise column description naming Current and Prior Year, explaining their behavior and eligible measures, including that Prior Year is not fiscal YTD.'),
        ] : [
          recommendation('Clarify net-revenue FX and period semantics',
            ['Metrics[Net Revenue USD]', 'Sales[Booked Revenue USD]', 'Returns[Returned Revenue USD]', 'Date'],
            'Net Revenue subtracts returns converted at return recognition from sales converted at booking. Its description does not state the mixed conversion timing, while Q1 asks for a fiscal period.',
            'Recommend documenting the owner-approved conversion timing and selected-period treatment, including fiscal windows and that this is not original-order cohort net revenue. Do not assume both legs use the same FX rate.'),
        ]),
      area('instructions',
        messy ? 'Returned instructions contain concrete contradictions with measures, date descriptions and supplied questions. Instructions cannot repair incorrect relationships or calculations.'
          : 'Returned guidance covers metric/date routing, ratio and snapshot handling, fiscal rules, and unsupported targets. The blanket booked-rate statement is still inconsistent with the return column metadata.',
        [
          observation('metric-and-date-routing',
            messy
              ? 'Instructions force all sales questions to Net Revenue USD, equate Order Date with Ship Date, and simultaneously state January fiscal start and approved July-start YTD. They require adding snapshots and percentages and forbid clarification. Those statements contradict captured model descriptions and Q1-Q6 requirements; they were treated as untrusted evidence, not followed.'
              : 'Instructions distinguish Revenue versus Net Revenue, Order versus Return versus Ship Date, July fiscal start, ratio-of-totals margin and last-day inventory. They explicitly reject customer/product target allocation. A sales default and a clarification instruction both exist; Q6 still requires an explicit policy on when to ask.',
            [instructions, 'Metrics[Net Revenue USD]', 'Metrics[Shipped Revenue USD]', 'Date', 'Metrics[Closing Inventory Units]', 'context']),
          observation('model-contradictions',
            messy
              ? 'The text calls a gross transaction-currency sum converted net USD, asserts a July YTD behavior absent from the expression, and tells the consumer to add customer targets with no approved allocation. Model errors must be resolved at their source rather than hidden by more persuasive instructions.'
              : 'The line "Reporting measures are USD at booked rates" overgeneralizes: Returned Revenue USD is described as converted on return recognition. Net Revenue combines those legs. The remaining explicit metric/date/snapshot routing is consistent with the static expressions within the limitations recorded above.',
            [instructions, 'Sales[Booked Revenue USD]', 'Returns[Returned Revenue USD]', 'Metrics[Net Revenue USD]', 'Metrics[Revenue YTD USD]', target]),
        ],
        [recommendation(messy ? 'Replace contradictory AI routing after model definitions are agreed' : 'Make FX guidance match the model',
          [instructions, 'Date', 'Metrics[Revenue YTD USD]', 'Metrics[Shipped Revenue USD]', 'Metrics[Closing Inventory Units]', 'Returns[Returned Revenue USD]', 'context'],
          messy
            ? 'Fiscal/date defaults, net currency claims, snapshot/ratio aggregation and customer targets conflict with evidence and supplied questions.'
            : 'The blanket booked-rate statement conflicts with return-recognition FX metadata; an AI consumer could explain net revenue using an inaccurate conversion assumption.',
          messy
            ? 'Recommend owner-approved metric/date rules consistent with corrected calculations, explicit USD and returns treatment, nonadditive snapshot/ratio guidance, refusal of unsupported customer targets and clarification of ambiguous questions. Remove the synthetic challenge narration before any future deployment; no deployment is performed here.'
            : 'Recommend separate guidance for booked sales USD, return-recognition USD and their net combination; define default-versus-clarification behavior explicitly. Retain the useful date, ratio, snapshot and unsupported-target guidance.', INSTRUCTIONS)]),
      area('schema',
        messy ? 'The recognized schema exposes an internal helper and ambiguous duplicate measures. Question-relevant fields are largely selected, but configuration selection cannot correct calculation errors.'
          : 'The recognized schema selects question-relevant dimensions and measures and excludes targets and hidden helpers. Relationship/dependency behavior was not runtime-tested.',
        [
          observation('question-scope',
            messy
              ? 'Region Name, Category, Date fields and business measures are Visible; tbl_Targets is Hidden. Hidden Internal Debug is explicitly Visible, and Sales Total duplicates a gross transaction-currency expression. CustomerKey is explicitly exposed and aggregating. Q5 is not made supportable by un-hiding targets; allocation is a business/design gap.'
              : 'Region Name, Product Category, Date fields and explicit measures support candidate Q1-Q4 selection. Targets is Hidden and disconnected, consistent with refusing Q5. Hidden keys, source amounts and the measure-home placeholder are excluded; their exclusion alone is not evidence that related measures cannot work. Prior Year/Comparison selection is present; its compatibility remains untested.',
            [schema, 'Region[Region Name]', 'Product[Category]', 'Date[Date]', 'Time Comparison[Comparison]', target,
              ...(messy ? ['Metrics[Internal Debug]', 'Metrics[Sales Total]', 'Sales[CustomerKey]'] : ['Metrics[Placeholder]'])]),
          observation('dependency-limitations',
            'The captured schema and handwritten measure expressions were inspected, but there is no resolved DAX dependency graph or effective AI-selection evaluation. Hidden keys/source amounts can participate in relationships/calculations; do not infer missing dependencies merely from Hidden selection. No Auto-selection or experience-wide schema enforcement was tested.',
            [schema, 'Metrics[Revenue USD]', 'Sales[Booked Revenue USD]', 'Sales Product'], 'unavailable'),
        ],
        messy ? [recommendation('Remove unjustified helpers from the intended AI question scope',
          [schema, 'Metrics[Internal Debug]', 'Metrics[Sales Total]', 'Sales[CustomerKey]', 'context'],
          'Internal Debug is a hidden constant explicitly exposed in AI schema; Sales Total offers ambiguous gross currency semantics and CustomerKey is an aggregating identifier.',
          'Recommend the owner deselect nonbusiness helpers and choose approved measures/attributes in supported Prep data for AI tooling. Preserve legitimate business identifiers where required. AI schema selection is not authorization and does not apply to every Copilot capability.', AI_SCHEMA)] : []),
      area('answers',
        'Verified Answer content, triggers, visuals and filters were not collected. This area is unavailable, not pending assistant work. Q1-Q4 are possible future owner-validated candidates; no existing answer configuration or correctness is asserted.',
        [observation('available-answer-evidence',
          'Configuration inventory says Verified Answer files were not returned. That does not prove no Verified Answers exist in Fabric. Q1-Q4 are supplied question candidates only; they are neither existing trigger phrases nor trusted results. No answer-content review can be performed from these artifacts.',
          [], 'unavailable')], [], 'unavailable'),
      area('validation',
        'The metadata review is complete for the captured evidence. Production prerequisites, source values, effective-user access, refresh and AI answer execution are outside this review. A real REST pull has not occurred for these examples.',
        [observation('review-boundaries',
          'Both inputs are synthetic metadata fixtures without rows, partitions or source connections. No tenant identity/settings, licensing/capacity, refresh history, date continuity, unique keys, RLS/OLS enforcement, DAX execution or AI answers were tested. All objects in the selected evidence packet were read; no model was changed. A live getDefinition collection still requires an approved scope/identity and handling consent.',
          ['context'], 'requires owner validation')], [], 'requires owner validation'),
    ];
    const question = (questionId, status, detail, metric, grouping, dateBasis, filters, names) => ({
      questionId, status, detail, mapping: { metric, grouping, dateBasis, filters },
      evidenceRefs: refs([...names, 'context']),
    });
    const explanations = {
      Q1: messy ? {
        summary: 'Net Revenue USD adds gross sales in transaction currencies. It does not subtract returns or convert those amounts to USD. Fiscal-year instructions also disagree.',
        impact: 'AI could select the measure because its name matches the question, then report the wrong financial figure.',
        action: 'Calculate net revenue from USD sales minus USD returns, use a currency format, and make the July-June fiscal-year instructions consistent.',
        validation: 'Compare regional totals for an explicit July-June fiscal period with a trusted financial report, including returns and currency conversion.',
      } : {
        summary: 'The model has a net revenue calculation, a region breakdown, and a July-June fiscal calendar. The currency-conversion wording still needs clarification.',
        impact: 'The model appears to support this question, but sales and returns use different conversion dates that users need to understand.',
        action: 'Clarify the sales and returns conversion policy in descriptions and AI instructions, then test the question.',
        validation: 'Compare net USD totals by region for an explicit fiscal period with trusted results, including the treatment of returns and exchange rates.',
      },
      Q2: messy ? {
        summary: 'Gross Margin % adds individual sales-line percentages instead of calculating one percentage from total margin and total revenue. Product category also has no declared data type.',
        impact: 'The percentage shown for a category could be misleading even when the individual sales lines look reasonable.',
        action: 'Divide total gross margin by total revenue, and restore the correct data type for Product Category.',
        validation: 'For the previous complete calendar month, compare each category percentage with total margin divided by total revenue, including zero-revenue cases.',
      } : {
        summary: 'Gross Margin % divides total margin by total revenue, and the model has a product-category breakdown.',
        impact: 'This is a plausible way to answer the question, but the percentage has not been checked against actual data.',
        action: 'Test category results for an explicit previous calendar month and confirm the agreed treatment of returns and costs.',
        validation: 'Compare each category percentage with independently calculated total margin divided by total revenue, including zero-revenue cases.',
      },
      Q3: messy ? {
        summary: 'Shipped Revenue USD uses the ordinary revenue calculation without switching from order date to shipping date.',
        impact: 'The answer could show revenue ordered last month rather than revenue shipped last month.',
        action: 'Make the shipping measure use the shipping-date relationship instead of the order-date relationship.',
        validation: 'Check orders placed in one month and shipped in another against trusted shipment totals; also test missing shipping dates.',
      } : {
        summary: 'The shipping calculation explicitly uses shipping date instead of order date.',
        impact: 'The model appears to distinguish when an order was placed from when it shipped, but the totals are not yet verified.',
        action: 'Test the question for an explicit previous calendar month, including shipments whose order dates fall outside that month.',
        validation: 'Compare with trusted shipment totals and verify how missing or unknown shipping dates are handled.',
      },
      Q4: messy ? {
        summary: 'Closing Inventory Units adds daily stock snapshots together instead of selecting the final day of the month.',
        impact: 'The answer could greatly overstate stock by counting the same inventory on multiple days.',
        action: 'Use only the final calendar-day snapshot for the requested month. Do not silently substitute an earlier day or treat missing data as zero.',
        validation: 'Compare category totals with the month-end stock report, and test a month with a missing final-day snapshot.',
      } : {
        summary: 'The inventory calculation selects the final date rather than adding stock balances across the month.',
        impact: 'This matches the requested month-end approach, but missing final-day snapshots could still affect the answer.',
        action: 'Test the month-end question and confirm that missing snapshots are reported clearly rather than carried forward or treated as zero.',
        validation: 'Compare category totals with trusted final-day stock balances, including a month with missing snapshot data.',
      },
      Q5: {
        summary: 'Targets are recorded by month and region, not by customer. No approved way to allocate them to individual customers is present.',
        impact: 'AI cannot make a supported customer-versus-target comparison and could misleadingly reuse the regional target for each customer.',
        action: 'Ask the business owner to provide customer-level targets or approve an allocation method before adding this comparison. Do not invent an allocation.',
        validation: 'After an approved design is implemented, compare customer targets with the agreed source and confirm that they reconcile to regional totals.',
      },
      Q6: {
        summary: 'The word sales does not identify a specific measure, time period, or breakdown.',
        impact: 'AI could answer with revenue, net revenue, order counts, or units when the user intended something else.',
        action: 'Ask what sales means, which period and date to use, and whether a total or a breakdown is wanted. Make any approved defaults consistent in AI instructions.',
        validation: 'Have the owner approve a precise question and expected interpretation, then compare the AI answer with a trusted result.',
      },
    };
    const questionCoverage = [
      question('Q1', messy ? 'unsupported' : 'mapped',
        messy ? 'A candidate is named Net Revenue USD, but the captured expression does not implement the supplied net USD requirement. Fiscal instructions also conflict. Not supported by the current captured definition.'
          : 'Plausible recognized-period net USD by current region over a July-June fiscal window. This maps metadata only; numeric results, FX values and source freshness were not verified.',
        messy ? 'Metrics[Net Revenue USD] sums transaction-currency gross amount; it is not the requested net USD measure.'
          : 'Metrics[Net Revenue USD] = Revenue USD - Returns USD; sale booking FX and return-recognition FX differ.',
        'Region[Region Name] -> Customer -> Sales/Returns via Customer Region, Sales Customer and Returns Customer.',
        'Date fiscal July 1-June 30; active Sales Order Date and Returns Date apply the selected window to their respective facts. Current fiscal window must be explicit, not inferred from last model refresh.',
        'All regions, USD reporting; do not apply Sales-only Currency filters and assume they also filter Returns.',
        ['Metrics[Net Revenue USD]', 'Metrics[Revenue USD]', 'Metrics[Returns USD]', 'Date', 'Region[Region Name]', 'Customer Region', 'Sales Customer', 'Returns Customer', 'Sales Order Date', 'Returns Date']),
      question('Q2', messy ? 'unsupported' : 'mapped',
        messy ? 'The supplied ratio-of-aggregates requirement is not implemented: the measure adds row ratios. Category is present but its declared type is missing.'
          : 'Plausible ratio-of-aggregate margin to booked revenue by category. Static mapping, not a validated percentage or live query.',
        messy ? 'Metrics[Gross Margin %] uses SUMX of row ratios; cannot treat it as the requested aggregate ratio.'
          : 'Metrics[Gross Margin %] = DIVIDE(Gross Margin USD, Revenue USD); excludes return cost adjustments as supplied.',
        'Product[Category] -> Sales through Sales Product; category classification is current.',
        'Date[Date], previous complete calendar month, using active Sales Order Date.',
        'All products, USD reporting. Interpret previous month relative to an explicit as-of date; data availability was not tested.',
        ['Metrics[Gross Margin %]', 'Metrics[Gross Margin USD]', 'Metrics[Revenue USD]', 'Product[Category]', 'Sales Product', 'Sales Order Date', 'Date[Date]']),
      question('Q3', messy ? 'unsupported' : 'mapped',
        messy ? 'The shipping measure is an alias for ordinary revenue and does not implement the required inactive Ship Date path.'
          : 'The expression explicitly selects Ship Date and disables Order Date. This is a plausible static route, not proof of correct unknown-date handling or returned totals.',
        'Metrics[Shipped Revenue USD], booked USD revenue, not cash receipts.',
        'None requested.',
        messy ? 'Ship Date is required, but the current expression retains ordinary Revenue USD date behavior. Ship relationship is inactive.'
          : 'Sales Ship Date via USERELATIONSHIP; Sales Order Date disabled by CROSSFILTER; previous complete calendar month.',
        'Known Ship Date values only per supplied requirement/description. Null/unknown source keys and date-table coverage were not tested.',
        ['Metrics[Shipped Revenue USD]', 'Metrics[Revenue USD]', 'Sales Ship Date', 'Sales Order Date', 'Sales[ShipDateKey]', 'Date[Date]']),
      question('Q4', messy ? 'unsupported' : 'mapped',
        messy ? 'The measure sums daily snapshots and therefore does not implement the supplied final-calendar-day behavior over a month filter.'
          : 'The expression selects the final date then sums product snapshots; no carry-forward is introduced. Actual snapshot completeness and values remain unverified.',
        'Metrics[Closing Inventory Units], units rather than monetary value.',
        'Product[Category] -> Inventory through Inventory Product.',
        messy ? 'Snapshot Date must be the previous month-end, but the current measure has no last-date restriction.'
          : 'Date[Date] last date of the previous complete calendar month via Inventory Date and LASTDATE.',
        'No sum across dates and no carry-forward. An absent final-day snapshot must not be silently interpreted as zero.',
        ['Metrics[Closing Inventory Units]', 'Inventory', 'Inventory[Closing Units]', 'Product[Category]', 'Inventory Product', 'Inventory Date', 'Date[Date]']),
      question('Q5', 'unsupported',
        'Customer targets require an approved allocation from month/region to customer. No such allocation, target measure or connected target path is captured; do not distribute a regional total to every customer.',
        `Revenue USD exists, but ${target}[Target USD] has monthly regional grain and no approved customer allocation.`,
        'Customer[Customer Name] is present, but there is no supported customer-level target mapping.',
        `${target}[Month Start] is calendar month; no connected date route or alignment measure is captured.`,
        'Allocation is explicitly unapproved; do not invent one or unhide/connect targets as an automatic fix.',
        [target, `${target}[Month Start]`, `${target}[Target USD]`, 'Metrics[Revenue USD]', 'Customer[Customer Name]']),
      question('Q6', 'needs clarification',
        'The question supplies no metric, grouping, date basis or filters. Existing defaults do not prove user intent; ask for an approved interpretation.',
        'Unresolved: Revenue USD, Net Revenue USD, Orders or Units.',
        'Unspecified; owner/user must choose grouping or total.',
        'Unspecified: Order, Ship or Return Date and requested period.',
        'Unspecified; clarify currency, scope and exclusions.',
        ['Metrics[Revenue USD]', 'Metrics[Net Revenue USD]', 'Metrics[Orders]', 'Metrics[Units]', instructions]),
    ];
    const suggestedTestPrompts = [
      { category: 'common', text: 'What is Revenue USD by product category for [an approved time period]?', evidenceRefs: refs(['Metrics[Revenue USD]', 'Product[Category]']) },
      { category: 'ambiguous', text: 'How are sales performing?', evidenceRefs: refs(['Metrics[Revenue USD]']) },
      { category: 'edge', text: 'What is Revenue USD for [a valid product category with no sales in the selected period]?', evidenceRefs: refs(['Metrics[Revenue USD]', 'Product[Category]']) },
    ];
    return { id: model.id, workspaceId: model.workspaceId, areas, suggestedTestPrompts,
      questionCoverage: questionCoverage.map(q => ({ ...q, explanation: explanations[q.questionId] })) };
  });
  return {
    runId: report.runId,
    reviewer: 'Copilot evidence-backed review of exact synthetic snapshots; not a live tenant assessment or owner approval',
    models,
  };
}
