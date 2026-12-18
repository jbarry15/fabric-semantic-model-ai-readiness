# Semantic Model AI Readiness Assessment

[Overview](README.md) | **[Getting started](GETTING-STARTED.md)** | [Sample report](examples/sample-report/README.md)

An independent, read-only accelerator that assesses existing Microsoft Fabric
and Power BI semantic models for AI readiness, including use with Copilot and
conversational BI.

**Built to extend the Microsoft Fabric skill's AI-readiness guidance, not replace
the skill.** This independently implemented accelerator adds scoped metadata
collection, repeatable assessment, evidence-backed recommendations and shareable
multi-model reporting around that guidance. It is not an official Microsoft
extension or a technical plug-in to the upstream skill.

This project combines automated metadata checks and an evidence-backed review
methodology informed by Microsoft Learn and `skills-for-fabric` guidance for AI
readiness, semantic modeling and DAX. It packages collection, assessment and a
shareable multi-model report into one workflow. It does not replace the upstream
skill's broader authoring workflow or define a Microsoft-approved scoring or
certification standard.

This tool helps identify improvements to your semantic model. It does not test
or guarantee the accuracy of AI-generated answers.

## Sample report

Example assessment using fictional models.

[![Sample assessment showing workspace and model selectors and summary cards](examples/sample-report/preview.png)](examples/sample-report/README.md)

[Download interactive sample](examples/sample-report/index.html) (optional).
Use GitHub's **Download raw file** button, then open the downloaded HTML in your browser.

## What this provides

| Component | Purpose |
|-----------|---------|
| [Getting started](GETTING-STARTED.md) | First-run walkthrough for Windows: required software, official download links, installation, sign-in and your completed report. |
| [Portable skill](skills/semantic-model-ai-readiness/SKILL.md) | Copilot CLI and Claude Code workflow for approved collection, assessment and local delivery. |
| [Installation and usage](skills/semantic-model-ai-readiness/README.md) | Host setup, live permissions, commands, supported inputs and limitations. |
| [Agent implementation reference](skills/semantic-model-ai-readiness/references/ai-readiness-review.md) | Detailed review instructions and internal output format for the assistant and maintainers. No user action required. |
| `scripts/readiness.mjs` inside the skill bundle | Direct CLI entry point for live workspace scanning and optional admin discovery. |

**New here?** Follow [Getting started](GETTING-STARTED.md), then
[Reading the assessment](#reading-the-assessment). The skill and agent reference
are available for transparency; you do not need to follow their internal JSON
contracts or commands when asking the assistant to run an assessment.

Choose your scope before running: provide a tenant and approved workspace ID(s).
For a specific model, provide its ID with one workspace; otherwise, omit model
IDs to assess all models in the named workspace(s). The report dropdowns filter
collected results; they do not search or scan additional workspaces.

For live assessments, install Azure CLI using your organization's approved
process. On Windows, if WinGet is blocked, use Microsoft's
[direct 64-bit MSI download](https://aka.ms/installazurecliwindowsx64) or see
the [installation instructions](https://learn.microsoft.com/en-us/cli/azure/install-azure-cli-windows).
If downloads or installations are restricted, contact your IT team.

## Recommended customer pattern

1. **Scope explicitly** - agree on workspace/model, consumption experience and assessment identity; business questions are optional context.
2. **Confirm live access** - use customer-approved Azure CLI access; tenant-admin discovery is separate and optional.
3. **Collect and assess** - run the portable skill or CLI without deploying Fabric items.
4. **Review coverage first** - identify failed captures, partial definitions and evidence not collected.
5. **Review findings** - the skill reviews captured evidence against eight Microsoft guidance areas and attaches recommendations with official documentation links.
6. **Validate manual gates** - confirm business relevance, Prep for AI quality, effective-user security and trusted answers.
7. **Remediate separately** - use the customer's normal model-authoring and release process; this accelerator makes no model changes.

## Assessment capabilities

- Scans explicitly approved Fabric workspaces or selected models through REST.
- Separately discovers admin inventory when explicitly authorized.
- Runs 15 base automated metadata checks plus one conditional AI-schema check.
- Adds an assistant-led review across eight guidance areas with evidence references,
  recommended changes and official Microsoft Learn links. The direct scanner alone
  leaves contextual areas visibly not reviewed.
- Reviews applicable semantic-model practices, including relationships, dates,
  measure formats, calculation groups and business-friendly metadata, when the
  evidence supports it. These are recommendations, not a complete model audit.
- Produces one self-contained HTML report and machine-readable JSON.
- The HTML selects one model at a time: its counts, priority issues, complete
  review and evidence. Printing/PDF includes only the selected model.
- Includes interactive relationship maps, with a full-window map view in a
  separate browser tab. Review badges and amber relationship lines link directly
  named checks or cited recommendations; unmarked items are not a pass. Maps use
  captured metadata; no extra API calls are made.
- Runs through an installable Copilot CLI / Claude Code skill, or directly without AI.

No Fabric notebook, Lakehouse, reporting semantic model, Fabric App or MCP server
is deployed. No models are changed and no business-data queries are executed.

### Reading the assessment

Use the Workspace dropdown to narrow the model dropdown, then select one model.
Workspace names and IDs are shown when available; IDs are shown with a warning
when names cannot be retrieved. Models without an ID appear
under Unknown workspace.

The report also shows the model's `configuredBy` identity when the scoped Power
BI dataset API returns it. This identity is saved in the report and may differ
from the accountable business owner; confirm ownership separately.

A scan first produces a **preliminary report** with automated checks only.
The assistant must complete and attach its contextual review before delivering
the reviewed report. The initial report displays a warning when that step is
missing; it is not an AI-readiness verdict.

Under AI readiness review, suggested test prompts provide model-based starting points to adapt and run in
the intended AI experience. They are not verified answers or executed tests.
Define expected results with the model owner and compare them with trusted data.
See [Microsoft's guidance on focused business questions](https://learn.microsoft.com/en-us/power-bi/create-reports/copilot-evaluate-data#start-with-focused-business-questions).

An optional, separately approved report-metadata collection can search named
report workspaces without admin APIs. Its evidence is shown under Report
context in the AI readiness review; unsearched or inaccessible reports remain
unreviewed. See the [usage guide](skills/semantic-model-ai-readiness/README.md#understand-the-report)
for permissions and limitations.

| Section | Purpose |
|---------|---------|
| Model summary | Capture status, table/measure counts, model review issues, AI review recommendations and general follow-ups. |
| What we could and couldn't review for this model | A prominent, collapsed panel explaining available information and unchecked areas for the selected model. |
| Semantic model definition and AI schema checks | All executed metadata-rule results, with detected issues first and expandable evidence. Suggested actions appear only for detected issues. No search or result filter is needed. |
| AI readiness review | Eight model-review areas, including semantic-model design practices, with recommendations and evidence. |
| Model structure and supporting details | Interactive table/relationship map, relationship details and collapsed model evidence. |
| Additional recommendations | General next steps and other checks to consider, not additional detected issues or completed tests. |

The **How to read this report** tab explains sections and statuses.
**Expand model map** gives the selected diagram more room in the current page;
**Open model map in new tab** is also available. Neither opens or modifies the
actual model in Fabric. When Fabric returns a complete saved `diagramLayout.json`,
the map uses its table positions, scaled to fit the report cards. Otherwise it
arranges tables automatically, grouping separate relationship networks and
using cardinality as a layout hint. The automatic layout attempts to separate
snowflake levels, and unlinked tables share a row at the bottom. Saved layouts
retain their original relative positions instead. Lines and cards are drawn by this report,
not copied from Fabric, so the appearance can differ. Placement does not prove
fact or dimension roles, and complex diagrams may still have crossing lines.
Tables and links support
keyboard selection, pan/zoom and existing-issue highlighting. **Expand fields**
on a table card opens a scrollable list of all captured columns and measures;
selecting the card still opens its details. Relationship
settings are not proof of key uniqueness, data quality or tested query behavior.
Relationship columns show their captured data type and visibility; select a
table to see those details for its other columns. A hidden column or table is
not a security boundary. Disconnected cards identify calculation groups and
possible measures tables; a measures-table label is a hint, not a confirmed
table type. Calculation groups are excluded from the disconnected-table check.
Select an evidence ID in a recommendation to open the corresponding captured
model detail beneath the diagram.
Printing fits the selected model's map and restores the on-screen view afterward.
The report remains one self-contained offline HTML file.

### What the checks cover

| Check ID | Observation |
|----------|-------------|
| SM-AI-103 | Many-to-many, bidirectional or automatic-filter relationships needing justification. Inactivity alone is not flagged. |
| SM-AI-106 | Visible technical key-like columns; heuristic, not a requirement to hide business identifiers. |
| SM-AI-201 | Technical-looking exposed names; business vocabulary still needs owner review. |
| SM-AI-202 | Missing descriptions; presence does not establish semantic quality. |
| SM-AI-203 | Hidden objects explicitly marked Visible in a recognized AI schema; not run if the schema is unavailable or unreadable. |
| SM-AI-206 | Descriptions over 200 characters needing review of their opening context. |
| SM-AI-301 | Explicit measure count; business KPI coverage remains unverified. |
| SM-AI-307 | Numeric identifier-like columns with aggregating/default summarization; review whether not summarizing or an intentional count is appropriate. |
| SM-AI-308 | Missing calculation-group column descriptions; item-usage meaning remains unverified. |
| SM-AI-701 | Visible tables without relationship endpoints, excluding calculation groups; other intentionally disconnected tables are possible. |
| SM-AI-702 | Empty hierarchies or levels referencing absent columns; not a logical hierarchy assessment. |
| SM-AI-703 | Visible data columns without declared data types; not proof of correct/incorrect source data. |
| SM-AI-704 | Descriptions exactly repeating the object name (case-insensitive). |
| SM-AI-705 | Repeated nonempty measure expressions; identical text does not prove redundant business meaning. |
| SM-AI-706 | Declared type differences between relationship endpoints; not proof of invalid values or incompatible types. |
| SM-AI-707 | Sort-by properties referencing an absent column or the column itself; business ordering remains unverified. |

### Broader guidance review

The skill uses a self-contained [agent implementation reference](skills/semantic-model-ai-readiness/references/ai-readiness-review.md),
informed by pinned Microsoft `skills-for-fabric` guidance for
[AI readiness, semantic modeling and DAX](skills/semantic-model-ai-readiness/references/ai-readiness-review.md#sources-and-attribution).
The [report-authoring expressions reference](https://github.com/microsoft/skills-for-fabric/blob/ec8d7ec2e0219e49061d981dc1a5215e6623a3b2/skills/powerbi-report-cli/references/authoring/expressions.md)
supplements interpretation of supported report metadata. The accelerator runs
its own scanner and assistant review; it does not launch the upstream skills as
separate workflows. No authoring skill or notebook is required. Models and Prep
for AI artifacts are **never changed**. The reference is for the assistant and
maintainers, not a checklist users must implement.

The review covers business context, architecture/measures, naming, descriptions,
AI instructions, AI schema, Verified Answers and validation boundaries.

Each contextual recommendation cites captured evidence and a direct official
documentation link. Model recommendations appear under AI readiness, Semantic
model, or DAX and calculations, with expandable evidence and a brief review
scope in each category. Report context separately presents the optional review
of linked report metadata, when collected. Assessment-wide validation is shown
separately; detailed observations remain in `assessment.json`.
An empty category is not a pass. Missing evidence, business decisions and runtime validation
remain explicit; no score or blanket compliance claim is produced.

The review follows three passes: **model structure, business meaning, and AI
preparation**. Every area requires topic-level observations with model evidence
or an explicit limitation, rather than a blanket "reviewed" label. Selected
calculated-column/calculation-item expressions, sorting and dynamic formats are
included for review. The assistant also considers captured DAX for concerns
such as denominator handling, filter context and date logic. These are
evidence-backed recommendations, not new automated checks. This remains static
assistant review, not executed DAX, a correctness or performance test, or a
resolved dependency graph.

**API-only collection:** Fabric APIs supply the model metadata; no exported
model, questions file or saved inventory is accepted as collection input.
Optional business context can be provided in conversation and recorded as text
with `--business-context`; it is not API-verified evidence or a required input.
The skill generates the HTML report and supporting JSON itself, including an
internal recommendation file. Users do not prepare these files. The assistant
review and report rendering run locally on the API-captured evidence; they are
not additional Fabric API operations. No XMLA/TOM, data profiling, security
testing or runtime collectors are included.

The assessment does not inspect Data Agent configuration: agent/source
instructions, topics, example queries, agent-specific schema-description
overrides or ontology configuration. Semantic-model descriptions and returned
Prep for AI artifacts are a separate scope.

Prep for AI artifact inventory, schema availability, Verified Answer files and
instructions remain in JSON under **configurationEvidence**, using `observed`,
`not returned` or `unreadable`. These describe availability, not quality.

These are contextual review signals, not official product eligibility rules.
The [implementation catalog](skills/semantic-model-ai-readiness/scripts/lib/rules.mjs)
defines checks and recommendations; the [usage guide](skills/semantic-model-ai-readiness/README.md#understand-the-report)
explains the report and its limitations. The
[agent reference](skills/semantic-model-ai-readiness/references/ai-readiness-review.md#json-field-reference)
defines internal output fields.

## Prerequisites

| Area | Requirement |
|------|-------------|
| Local runtime | Node.js 22 or later; no npm dependencies or Python required. |
| Live identity | Azure CLI with an existing approved sign-in to the explicitly selected tenant. |
| Workspace inventory | Viewer workspace role and applicable API authorization. |
| Model definition retrieval | Model read/write permission and applicable API authorization; Build alone is insufficient for this API. |
| Admin discovery | Separate administrator/service-principal approval and tenant configuration. Not required for scoped scanning. |
| Output location | New local directory outside source control, with handling appropriate to customer metadata. |
| AI assistant | Optional. Approve metadata handling before allowing Copilot/Claude to read inputs or results. |

For exact delegated scopes, identity differences and encrypted-label limitations,
see [installation and permissions](skills/semantic-model-ai-readiness/README.md#permissions-and-deployment-boundary).

## Quick start

Requires Node.js 22+, Azure CLI and approved live workspace/model access.
These PowerShell examples run from the repository root.

```powershell
$skill = "skills\semantic-model-ai-readiness"
node "$skill\scripts\readiness.mjs" --help
az login --tenant "<tenant-id>" --allow-no-subscriptions
node "$skill\scripts\readiness.mjs" scan --tenant "<tenant-id>" --workspace "<workspace-id>" --out "..\readiness-output\workspace-run-001"
```

Replace the placeholder IDs with the approved tenant and workspace IDs.
Open the generated `index.html` directly in a browser. Output directories must
be new; raw model definitions remain in memory and are not saved as exports.
Selected descriptions, model calculation/format expressions and returned AI instruction/schema metadata
are saved in a confidential review packet in HTML/JSON for the broader review.
Approve this handling before scanning or allowing an AI assistant to read it.
Direct CLI scans do not perform the assistant review. The skill attaches it with
the bundled `scripts/review.mjs` into a new output directory; see the review methodology.

Sign in directly to the customer-approved tenant. Listing a workspace does not grant definition access:
Fabric's definition API requires read/write model permission even for retrieval.
The accelerator only retrieves metadata; it never grants permissions.

## Install the skill

The portable bundle lives in `skills\semantic-model-ai-readiness`. This source
location is not a Copilot CLI auto-discovery directory. To install, copy the
**whole folder**, including scripts and tests, into the chosen host's supported
skill location:

| Host | Project installation | Personal installation |
|------|----------------------|-----------------------|
| Copilot CLI | `.github\skills\semantic-model-ai-readiness` | `~\.copilot\skills\semantic-model-ai-readiness` |
| Claude Code | `.claude\skills\semantic-model-ai-readiness` | `~\.claude\skills\semantic-model-ai-readiness` |

No installation is needed to run the CLI directly from the source folder.
See the [complete installation, permissions and usage guide](skills/semantic-model-ai-readiness/README.md).

## Evidence boundary

The engine identifies structural and descriptive gaps and inspects returned
Prep for AI artifacts. Missing or inaccessible evidence never becomes a clean check
or an assumed configuration failure. Exported-model assessment and TMDL input
are not supported; blocked live access requires customer permission/connectivity
review, not an export fallback.

BPA, resolved dependencies, live memory/cardinality/performance diagnostics,
effective-user security tests and actual Data Agent answer evaluation are not
implemented in this version. Business fit and release approval remain
customer-owned. No readiness percentage is calculated.

The HTML makes no network requests, but metadata an assistant reads enters that
assistant's conversation and follows its provider's policies. Keep customer
inputs and outputs outside Git and within approved data-handling boundaries.

## Output contract

| Output | Purpose |
|--------|---------|
| `index.html` | One self-contained offline report with workspace and model selectors, priority issues, model review results, categorized recommendations and review coverage, model-specific scope and interactive relationship maps. No inventory table, search/result filters or question cards. |
| `assessment.json` | Versioned run metadata, requested scope, inventory, collection errors and per-model findings. |
| `discovery.json` | Optional admin inventory only; does not establish AI readiness or trigger deep scanning. |

Each assessed model includes fifteen metadata checks and, only with a recognized
AI schema, one exposure check. Findings use `issue detected`, `no issue detected`
or `not applicable`, limited to the exact condition tested. The report displays
`not applicable` as **No items to assess**. Configuration
availability, uncollected evidence, optional diagnostics and required customer
validation are separate from findings. Capture status is
separate from readiness. See the
[agent reference's output contract](skills/semantic-model-ai-readiness/references/ai-readiness-review.md#json-field-reference)
for precise meanings.

## Customer validation required

- Approval of scope, identity, permissions and metadata handling.
- Business-domain fit, model ownership and curated source-data quality.
- Effective AI schema, instruction quality and useful Verified Answers.
- Data Agent source selection and current tenant/capacity/runtime prerequisites.
- Representative-user RLS/OLS testing and ground-truth answer evaluation.
- A live-tenant pilot before production delivery; mocked API tests do not establish tenant compatibility.

Released under the [MIT license](LICENSE).

## References

- [Semantic model best practices for Data Agents](https://learn.microsoft.com/en-us/fabric/data-science/semantic-model-best-practices)
- [Prepare data for AI in Power BI](https://learn.microsoft.com/en-us/power-bi/create-reports/copilot-prepare-data-ai)
- [Get Semantic Model Definition](https://learn.microsoft.com/en-us/rest/api/fabric/semanticmodel/items/get-semantic-model-definition)
