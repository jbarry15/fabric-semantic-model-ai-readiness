export const LEARN = 'https://learn.microsoft.com/en-us/fabric/data-science/semantic-model-best-practices';
import { OPTIMIZE, AI_SCHEMA } from './guidance.mjs';
export const PREP = 'https://learn.microsoft.com/en-us/power-bi/create-reports/copilot-prepare-data-ai';
const STAR = 'https://learn.microsoft.com/en-us/power-bi/guidance/star-schema';

// Retained IDs keep their lineage; retired checks are not emitted as placeholders.
export const RULES = [
  ['103', 'Model structure', 'High', 'Relationship settings to review', 'Ask the model owner why the flagged relationships use these settings. Change them only if the intended filtering requires it.'],
  ['106', 'Model structure', 'Medium', 'Visible columns that look like keys', 'Confirm whether people need these fields for analysis. Hide a key only if it is not needed.'],
  ['201', 'Names and descriptions', 'High', 'Names that look technical', 'Review the flagged names with the people who use the model and clarify terms that are hard to understand.'],
  ['202', 'Names and descriptions', 'High', 'Visible items without descriptions', 'Ask the owner to describe what each item means and, where relevant, its grain and units.'],
  ['203', 'Names and descriptions', 'High', 'Hidden model items marked visible in the AI schema', 'Review whether the flagged items belong in the intended AI experience. Confirm effective scope separately; hiding an item is not security.'],
  ['206', 'Names and descriptions', 'Medium', 'Descriptions longer than 200 characters', 'Review the descriptions and put the most important context first. Long descriptions are not automatically wrong.'],
  ['301', 'Measures and performance', 'High', 'Explicit measures', 'Confirm which business metrics are needed and create appropriate measures. Measure presence alone does not prove coverage.'],
  ['307', 'Measures and performance', 'Medium', 'Numeric IDs and codes set to summarize', "Review the summarization setting for numeric IDs, year and month numbers, and postal codes. Use Don't summarize when appropriate; counting may be intentional."],
  ['308', 'Measures and performance', 'Medium', 'Calculation group column descriptions', 'Describe the available calculation choices and when to use them; confirm the wording with the owner.'],
  ['701', 'Model structure', 'Medium', 'Visible tables without relationship links', 'Confirm the purpose of each table before adding a relationship. Calculation groups are excluded; disconnected measure and parameter tables can be intentional.'],
  ['702', 'Model structure', 'Medium', 'Hierarchy levels and column references', 'Review the flagged hierarchies and use the intended available columns for any needed drill-down.'],
  ['703', 'Model structure', 'Medium', 'Columns without declared data types', 'Confirm the appropriate types with the owner and source system. The check did not inspect the data values.'],
  ['704', 'Names and descriptions', 'Medium', 'Descriptions that repeat item names', 'Ask the owner to explain what each item means and when to use it, including units or grain where relevant.'],
  ['705', 'Measures and performance', 'Medium', 'Measures with the same formula text', 'Compare the purpose of the measures with their formulas. Keep intentional aliases; consolidate only when meaning and dependencies permit.'],
  ['706', 'Model structure', 'Medium', 'Relationship columns with different data types', 'Confirm how the related keys are represented and whether the types need to change. Data values and relationship behavior were not tested.'],
  ['707', 'Model structure', 'Medium', 'Sort settings and column references', 'Review the flagged sort settings and choose the intended column. Check the actual ordering separately.'],
].map(([number, category, severity, title, recommendation]) => ({
  checkId: `SM-AI-${number}`, category, severity, title, recommendation,
  source: number === '203' ? AI_SCHEMA : category === 'Model structure' ? STAR : OPTIMIZE,
  basis: 'Microsoft guidance; contextual assessment, not certification',
}));

export const NOT_ASSESSED = [
  { title: 'Business vocabulary and synonyms', detail: 'Linguistic-schema synonyms are not extracted. Review terminology with supported tooling and the business owner.' },
  { title: 'Resolved AI schema dependencies', detail: 'Resolved dependencies are not collected. Use supported live/TOM tooling to verify the objects required by selected measures.' },
  { title: 'Verified Answer trigger coverage', detail: 'Trigger phrases are not inspected. Review formal and conversational variations against the intended questions.' },
].map(item => ({ ...item, documentationUrl: LEARN }));

export const OPTIONAL_DIAGNOSTICS = [
  { title: 'Best Practice Analyzer', detail: 'Run a supported BPA/audit separately and preserve its rule/version provenance.' },
  { title: 'DAX maintainability', detail: 'Use a supported DAX analyzer and business owners for deep validation. Contextual recommendations are not an executed DAX analysis or correctness test.' },
  { title: 'Memory and cardinality', detail: 'Collect live diagnostics appropriate to the model and storage mode; no proxy statistics are inferred.' },
  { title: 'Conversational query performance', detail: 'Measure representative queries in the target environment; no timings are collected here.' },
  { title: 'Direct Lake storage health', detail: 'Where applicable, validate Delta health, fallback and runtime behavior separately; partition metadata does not establish health.' },
].map(item => ({ ...item, documentationUrl: OPTIMIZE }));
