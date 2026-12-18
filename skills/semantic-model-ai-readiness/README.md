# Semantic Model AI Readiness skill

A read-only assessment accelerator for **GitHub Copilot CLI and Claude Code**.
It collects approved semantic-model metadata through Fabric APIs, checks for
common issues, and adds an evidence-backed assistant review. You receive a
self-contained HTML report with recommendations and an interactive model map.
It never changes models, runs business queries or deploys Fabric items.

The assistant also reviews applicable semantic-model practices, such as
relationship and date design, measure formatting, calculation-group guidance
and business-friendly metadata. It uses captured evidence and identifies what
needs owner or runtime validation; it does not perform a full modeling audit.

The assessment draws on Microsoft guidance for AI readiness, semantic modeling
and DAX. It provides recommendations, not a certification or guarantee that AI
answers are accurate.

## Where to start

**First time using this repository?** Follow the
[Getting started walkthrough](../../GETTING-STARTED.md) for Windows, including
exact prerequisites, official download links and a complete first run.
This repository-level guide is optional and is not required inside the installed bundle.

Follow **install → approve access → run → understand the report**.
This README covers those steps. The report also includes a **How to read this
report** tab.

[SKILL.md](SKILL.md) contains the instructions the assistant follows.
The [agent implementation reference](references/ai-readiness-review.md) contains
the evidence rules, internal commands and JSON contracts for agents and maintainers.
You do not need to author JSON or follow those internal steps to use the skill.

## Install

Want to see the result first? The repository includes a
[six-model sample report and screenshot](../../examples/sample-report/README.md),
made entirely from fictional metadata. Download and open the HTML to try the
model selector, completed reviews and relationship maps without installing the skill.
The example is optional and is not required in the installed bundle.

Copy the **whole** `skills\semantic-model-ai-readiness` folder, including its
scripts and references, to a supported skill location:

| Host | Project installation | Personal installation |
|---|---|---|
| Copilot CLI | `.github\skills\semantic-model-ai-readiness` | `~\.copilot\skills\semantic-model-ai-readiness` |
| Claude Code | `.claude\skills\semantic-model-ai-readiness` | `~\.claude\skills\semantic-model-ai-readiness` |

Use your platform's path separators. The source folder is not automatically
discovered by Copilot CLI. Restart/reload skills in your host after copying.
Personal installation requires the user's approval. No files outside the bundle
are required.

An optional community installer can discover the standard `SKILL.md`:

```powershell
npx skills add https://github.com/justinbarry_microsoft/fabric-semantic-model-ai-readiness --skill semantic-model-ai-readiness
```

This repository is private during the pilot. Use an authenticated checkout and
folder-copy installation if the community installer cannot access it. Review
and pin a released revision for customer use; the installer is not a runtime dependency.

Copilot CLI and Claude Code are the supported terminal surfaces. Claude.ai web,
M365 Copilot and hosts without local script execution are not supported.

## Prerequisites and access approval

- The scanner's first report is preliminary: automated checks alone are not the
  assistant-led review. From the skill directory, verify the reviewed output
  after attaching the review with `node scripts/review.mjs --verify --assessment <reviewed-assessment.json>`.
  Verification checks review records, not answer correctness. Capture failures
  appear in `assessment.json` under `errors` and in the HTML collection summary.
- **Node.js 22 or later** and **Azure CLI** with an approved tenant sign-in.
  No npm dependencies, Python, notebook, Lakehouse, reporting semantic model,
  Fabric App or MCP server is needed.
  Windows users can use Microsoft's [64-bit MSI download](https://aka.ms/installazurecliwindowsx64)
  or [installation instructions](https://learn.microsoft.com/en-us/cli/azure/install-azure-cli-windows)
  if WinGet is blocked; follow your organization's approved installation process.
- The exact tenant and workspace/model IDs you are authorized to assess.
  Tenant-wide discovery requires separate approval.
- A new output directory outside source control and synced/public folders.
  Reports contain confidential model metadata and cannot overwrite a previous run.
- Approval to collect and save selected metadata, and separate approval for
  the assistant to read it into its AI conversation.

Authenticate using your organization's approved Azure CLI procedure. Never paste
tokens, passwords or secrets into the chat. The skill uses the existing sign-in;
it does not register applications, grant consent or sign in automatically.

### Permissions and deployment boundary

| Operation | Required access | What the skill does |
|---|---|---|
| Read workspace names and list semantic models | Viewer workspace role; delegated `Workspace.Read.All` or `Workspace.ReadWrite.All` | Reads only explicitly approved workspaces. |
| Retrieve a definition | **Read and write** permission on the semantic model; delegated `SemanticModel.ReadWrite.All` or `Item.ReadWrite.All` | Reads metadata only. Build alone is insufficient for this API, even though the assessment never modifies models. |
| Read configured-by metadata | Power BI `Dataset.Read.All` or `Dataset.ReadWrite.All`; dataset write permission is needed for the full response | Uses the non-admin dataset API for assessed models. The field may be unavailable; it does not establish the accountable business owner. |
| Use the signed-in identity | API/tenant policy must permit the identity and required Fabric/Power BI resource tokens | Uses the Azure CLI session; arbitrary credential providers and managed-identity deployment are not configured here. |
| Read encrypted labeled models | Definition retrieval may require rights to remove the label | Records failures; never removes labels. |
| Use optional admin discovery | Separate administrator/service-principal setup and approval | Not needed for a normal workspace assessment. See Advanced usage below. |

Definition/list APIs support users, service principals and managed identities,
subject to API and tenant policy; this implementation uses Azure CLI authentication.
Only public Azure/Fabric endpoints are implemented.
The assessment needs no new Fabric capacity or XMLA configuration. Existing
models and the intended AI experience still need their own licensing, capacity
and runtime configuration.

See Microsoft's [Get Semantic Model Definition](https://learn.microsoft.com/en-us/rest/api/fabric/semanticmodel/items/get-semantic-model-definition)
and [List Semantic Models](https://learn.microsoft.com/en-us/rest/api/fabric/semanticmodel/items/list-semantic-models),
and [Get Workspace](https://learn.microsoft.com/en-us/rest/api/fabric/core/workspaces/get-workspace)
for official API requirements.

## Run an assessment

After installing the skill and signing in, ask your assistant:

> Use semantic-model-ai-readiness to assess my approved Fabric workspace.
> Confirm the tenant, workspace and output location with me before collection.
> Complete the model review and generate the HTML assessment.

The assistant confirms scope and data handling, collects metadata through APIs,
reviews the available evidence and provides the completed report. You may supply
business context in conversation, but it is optional and is not treated as an
API-verified fact.

**You do not prepare local input files.** Exported models, questions files and
saved inventories are not accepted as collection inputs. HTML and supporting
JSON files are generated by the skill, including an internal recommendation
artifact managed by the assistant.

If access fails, the assistant explains the affected scope and required follow-up.
It does not switch to exported files or silently omit inaccessible models.
Pilot live collection in an approved test workspace before customer rollout;
mocked tests do not establish compatibility with your tenant.

## Understand the report

Open the generated `index.html` directly in a browser. It needs no server or
external resources. The Workspace selector defaults to all workspaces and narrows
the model selector, which controls the findings, review and map. Normal scans
read names for the approved workspaces and show names with their IDs. If a name
cannot be read, the ID and a warning are shown; model collection can still
complete. Models without an ID are grouped under Unknown workspace.

For each captured model, the report shows `configuredBy` when returned by the
Power BI workspace dataset API, or identifies why it is unavailable. The value
is retained in HTML and JSON; approve its handling and any AI processing before
collection. Confirm the accountable business owner separately. Optional admin
discovery can supply the value if the workspace lookup does not.

Under AI readiness review, the report proposes common, ambiguous and edge-case test prompts using available
model metadata. An assistant review can tailor them to approved business context.
They are suggestions, not executed tests or verified answers; confirm object
availability and expected results, then test in the intended AI experience. See
[Microsoft's guidance on focused business questions](https://learn.microsoft.com/en-us/power-bi/create-reports/copilot-evaluate-data#start-with-focused-business-questions).

Report context uses opt-in report metadata. Repeat `--report-workspace "<workspace-id>"` to search
specific approved report workspaces. The accelerator lists reports through the
Power BI API and matches returned dataset IDs to assessed models; it does not
search other workspaces or use admin APIs. Missing IDs and failed inventories
are reported as incomplete. Report definition retrieval requires report read
and write permissions and `Report.ReadWrite.All` or `Item.ReadWrite.All`;
listing requires `Report.Read.All` or `Report.ReadWrite.All`. Approve collection,
retention and any AI processing of report names, descriptions, visual labels
and field bindings separately. Definitions are parsed only for supported PBIR
page and visual metadata; legacy, unsupported and inaccessible parts are not
treated as passes. This does not execute visuals or validate report results.

For example, add `--report-workspace "<approved-report-workspace-id>"` to a
`scan` command. Repeat it for each approved report workspace, including the
model's workspace if reports there should be searched. A successfully collected
report is evidence, not an AI review: the assistant must attach a `reportReview`
using captured `R` references before recommendations appear.

| Report section | What it tells you |
|---|---|
| Model summary and priority issues | What was captured and which metadata issues deserve attention first. Capture completion is not an overall readiness verdict. |
| What we could and couldn't review for this model | Available evidence, collection gaps and areas not checked for the selected model. Expand the panel below the summary. |
| Semantic model definition and AI schema checks | Up to sixteen automated metadata checks, with evidence and suggested actions for detected issues. All results remain visible, issues first. |
| AI readiness review | The assistant's findings across business context, semantic-model design, naming, descriptions, AI instructions, AI schema, Verified Answers and validation limits. |
| Additional recommendations | General follow-ups and suggested checks, not problems already detected or tests already performed. |
| Model structure and supporting details | An interactive relationship map and the metadata behind the review. Expand fields on a table card to scroll through all captured columns and measures. Review badges and amber relationship lines identify directly linked checks or cited recommendations; unmarked items are not a pass. Selecting a table or relationship highlights its immediate connections; select it again or use Back to restore the full map. Use pan, zoom and Fit, or open the map in its own tab. |

The map uses captured relationship settings, not live query results. Solid/dashed
links show active/inactive relationships; arrows show known filter directions;
`1` / `*` shows configured cardinality (`?` means unavailable). Table coloring
does not establish fact/dimension roles. Opening the map in another tab opens
the same offline report, not the model in Fabric.

Expand **Model details behind this review** for supporting metadata.
Printing includes the selected assessment and expanded evidence, fits the map,
then restores the on-screen view.

The report does not include search/result filters, an all-model inventory table,
question cards or a readiness percentage.

### What the results mean

Automated results describe specific metadata conditions, not business correctness.
**Issue detected** means a check found its tested condition; **no issue detected**
means it did not, not that the whole model is ready. **No items to assess** means
the check found no eligible objects or comparable metadata; expand the result
to see why. The corresponding `assessment.json` result is `not applicable`.
Detected issues explain what the check found, why it may matter and a suggested
action; expand **Technical evidence** for the original counts and limitations.
The assistant's review explains recommendations, owner decisions and unavailable
evidence. Recommendations use plain language and include a separate impact only
when the evidence supports it; older reviews may combine explanation in the finding.
A review without recommendations is not certification or production approval.
Missing metadata is not automatically a model defect.

The report and its supporting `assessment.json` contain the same run's findings
and evidence. Optional admin discovery produces `discovery.json` for scope review,
not a readiness assessment. Most readers need only the HTML;
[JSON field definitions](references/ai-readiness-review.md#json-field-reference)
are documented for maintainers.

## Privacy and limitations

Raw definitions are processed in memory and are not saved as exports. Returned
configured-by identities, selected names, descriptions, measure/calculated-column/calculation-item DAX, dynamic
formats, relationship metadata and returned AI instruction/schema text are saved
as evidence in HTML/JSON. IDs, paths and governance metadata can also be sensitive.
Raw definitions, partitions/source connections, M expressions, business rows,
role expressions and tokens are not intentionally included.

The deterministic engine makes no AI calls. **Metadata read by an assistant
enters that AI conversation and is subject to its provider's controls.**
An offline report does not mean all AI processing stays local. Keep outputs in
the approved environment; uploading or sharing requires separate approval.

The credential screen stops on common credential-looking strings. It is
best-effort, not a guarantee of secret-free metadata, and has no bypass.
Remove and rotate real source secrets before rerunning. API failures are reported
without raw service bodies, tokens or CLI authentication output.
The report escapes model text and blocks network requests through its content
security policy; documentation links require a user click.

This assessment does **not**:

- Execute DAX/business queries, profile data, validate performance or test AI answers.
- Prove key uniqueness, correct calculations, effective-user RLS/OLS or production approval.
- Inspect Data Agent instructions, source selection, topics, example queries,
  agent-specific description overrides or ontology configuration.
- Resolve all dependencies, linguistic-schema synonyms, effective Auto AI schema
  selection or Verified Answer trigger/visual content. Returned file counts are
  not counts of evaluated answers.

Semantic-model descriptions and returned Prep for AI parts are in scope;
Data Agent configuration is separate. Unknown schema shapes and inaccessible
content remain explicit limitations. Full definition capture does not mean full
AI-readiness coverage, and hidden state is not a security boundary.

## Advanced usage

### Direct CLI: automated checks only

Use this path when you want to run the collector yourself without an assistant.
It creates the automated findings and evidence, but leaves the eight contextual
review areas **not reviewed**. Use the installed skill for the completed
assistant review; do not present CLI-only output as that full review.

Examples run from the repository root in PowerShell. Substitute your installed
skill location when running elsewhere:

```powershell
$skill = "skills\semantic-model-ai-readiness"
node "$skill\scripts\readiness.mjs" --help
az login --tenant "<tenant-id>" --allow-no-subscriptions
node "$skill\scripts\readiness.mjs" scan --tenant "<tenant-id>" --workspace "<workspace-id>" --out "..\readiness-output\workspace-run-001"
```

The sign-in example is for interactive users. Service principals must use the
organization's approved authentication procedure.
Repeat `--workspace` for multiple approved workspaces. To select models, use
one workspace and repeat `--model`:

```powershell
node "$skill\scripts\readiness.mjs" scan --tenant "<tenant-id>" --workspace "<workspace-id>" --model "<model-id>" --out "..\readiness-output\model-run-001"
```

**Tenant ID and at least one workspace ID are required; model IDs are optional.**
Omitting `--model` assesses all models in the named workspace(s).
For multiple workspaces in the same tenant:

```powershell
node "$skill\scripts\readiness.mjs" scan --tenant "<tenant-id>" --workspace "<workspace-id-1>" --workspace "<workspace-id-2>" --out "..\readiness-output\multi-workspace-001"
```

This creates one combined report with workspace and model selectors.
Collection is sequential, with explicit errors for inaccessible targets; large
scopes take longer and no tenant-scale benchmark has been validated.
Model filtering cannot be combined with multiple workspaces: use separate runs
to assess selected models in different workspaces. Different tenants also need
separate runs. Naming multiple workspaces never enables tenant-wide discovery.

Optional `--consumption` and `--business-context` text record approved context,
not discovered facts. Do not put secrets in command arguments.

| Exit code | Meaning |
|---|---|
| `0` | Collection completed, not an AI-readiness pass. |
| `2` | Partial/failed collection; outputs retained with explicit gaps. |
| `1` | Fatal input/runtime/output error; no successful output is promised. |

### Optional admin inventory

Admin discovery requires **separate approval** and does not automatically assess
the models it finds:

```powershell
node "$skill\scripts\readiness.mjs" discover --tenant "<tenant-id>" --workspace "<workspace-id>" --out "..\readiness-output\inventory-001"
```

Only with explicit tenant-wide approval, replace `--workspace` with
`--all-workspaces`. All-workspace discovery excludes personal/inactive workspaces.
Review the inventory and approve a workspace allowlist before running `scan`.
`discovery.json` is an output, not a scanner input.

The scanner requires a Fabric administrator or an approved service principal and
the applicable read-only admin API tenant configuration. Delegated admin tokens
use `Tenant.Read.All` or `Tenant.ReadWrite.All`. Microsoft specifies that the
service-principal app **must not** have Power BI admin-consent-required permissions
configured; do not apply delegated scope setup blindly to service principals.
See [metadata scanning setup](https://learn.microsoft.com/en-us/fabric/governance/metadata-scanning-overview)
and [admin scanner requirements](https://learn.microsoft.com/en-us/rest/api/power-bi/admin/workspace-info-post-workspace-info).

With that approval and access, fetch fresh governance context during a scan:

```powershell
node "$skill\scripts\readiness.mjs" scan --tenant "<tenant-id>" --workspace "<approved-workspace-id>" --include-governance --out "..\readiness-output\assessed-001"
```

This option calls admin APIs for the named workspaces only. It does not enable
tenant-wide discovery or widen definition collection. Errors remain explicit
and produce a partial-result exit code; governance metadata does not establish
ownership or approval. Discovery never grants definition access.

### Developer tests

Synthetic fixtures mock REST responses; they are not a customer-facing local
model input path. No tenant access is needed:

```powershell
node --test "$skill\tests\readiness.test.mjs"
```

Tests cover collection and report generation, evidence validation, escaping,
non-overwrite behavior, model isolation, relationship maps, rejected local inputs,
scope boundaries, pagination, retries, asynchronous operations and admin discovery.
They do not establish real-tenant compatibility.

For the rule catalog, collection internals, JSON fields, review attachment,
compatibility and schema history, use the
[agent implementation reference](references/ai-readiness-review.md).

## Sources

- [Microsoft Fabric semantic-model authoring skill](https://github.com/microsoft/skills-for-fabric/tree/main/skills/semantic-model-authoring) and the [pinned AI, modeling and DAX guidance](references/ai-readiness-review.md#sources-and-attribution).
- [Data Agent semantic-model best practices](https://learn.microsoft.com/en-us/fabric/data-science/semantic-model-best-practices).
- [Semantic-model definition structure, including Copilot parts](https://learn.microsoft.com/en-us/rest/api/fabric/articles/item-management/definitions/semantic-model-definition).
- [Official AI schema 1.0.0](https://github.com/microsoft/json-schemas/blob/main/fabric/item/semanticModel/copilot/schema/1.0.0/schema.json).
- [Copilot CLI skill installation](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills).

Microsoft Learn is authoritative for current product requirements. The pinned
reference records the guidance used, not Microsoft approval of this assessment.
