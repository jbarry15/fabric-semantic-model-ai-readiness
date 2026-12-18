# Getting started

[Overview](README.md) | **Getting started** | [Sample report](examples/sample-report/README.md)

Go from downloading this repository to opening your first completed assessment.
These instructions use **Windows PowerShell with either GitHub Copilot CLI
or Claude Code**. Choose one assistant; you do not need both.
You ask the assistant to run the skill; it executes the underlying scripts.

## 1. Install the required software

Use your organization's approved installation process. Install these on the
**same computer** where you will run the assessment:

| Required software | Why it is needed | Official download or installation instructions |
|---|---|---|
| Node.js **22 or later** | Runs the collector, checks and report generator. | [Download Node.js](https://nodejs.org/en/download). Choose a supported LTS version, Windows and the installer matching your computer. |
| Azure CLI | Signs in to your approved tenant and supplies API authentication. | [Download the 64-bit Windows MSI](https://aka.ms/installazurecliwindowsx64) or see [Microsoft's installation instructions](https://learn.microsoft.com/en-us/cli/azure/install-azure-cli-windows). If WinGet is blocked, use the MSI through your organization's approved process. |
| GitHub Copilot CLI **or** Claude Code | Loads the skill and performs the complete assistant review. Install only your chosen assistant using the instructions below. | [Copilot CLI installation](https://docs.github.com/en/copilot/get-started/cli-quickstart) or [Claude Code installation](https://code.claude.com/docs/en/setup). |

If your organization restricts downloads or installations, ask your IT team
for an approved Azure CLI installation. After installation, reopen PowerShell
before checking `az version` below.

### Install your chosen assistant

Choose **one** option below. These commands install the assistant program on
your computer, not the readiness skill; you will add the skill in step 3. If
your chosen assistant is already installed, skip its installation command and
check its version under Shared requirements.

**Option A: Install GitHub Copilot CLI**

With Node.js installed, open PowerShell and run this command to install
GitHub Copilot CLI:

```powershell
npm install -g @github/copilot
```

You need permission to use Copilot CLI under your GitHub account/organization
policy.

**Option B: Install Claude Code**

Follow [Anthropic's Windows installation instructions](https://code.claude.com/docs/en/setup#install-claude-code).
One supported PowerShell command to install Claude Code is:

```powershell
winget install Anthropic.ClaudeCode
```

If WinGet is unavailable, use the native PowerShell installer on the official
page. You need an account or provider configuration with Claude Code access,
approved by your organization; see [Claude Code authentication](https://code.claude.com/docs/en/authentication).

### Shared requirements

For either assistant, you need a GitHub account with access to this private
repository and a Microsoft Entra account authorized to read the target model
definition. Assistant sign-in and Microsoft/Fabric sign-in are separate.

No Git installation is required for the ZIP-based steps below. No Python,
MCP server, notebook, new Fabric capacity or project-level `npm install` is
required by this bundle.

Close and reopen PowerShell after installation, then check:

```powershell
node --version
az version
```

Then check **only your chosen assistant**:

```powershell
copilot --version
```

or:

```powershell
claude --version
```

Node.js, Azure CLI and your chosen assistant's version commands should succeed,
and Node.js must report version 22 or later.
If a command is not recognized, reopen PowerShell or ask your IT team to check
the installation and PATH before continuing.

## 2. Get this repository

If you already cloned the repository, use the existing local folder; you do not
need to download it again. Otherwise, sign in to GitHub, open the
[repository](https://github.com/jbarry15/fabric-semantic-model-ai-readiness),
select **Code → Download ZIP**, and extract it. GitHub may add `-main` to the
folder name. In either case, confirm the folder contains `README.md` and `skills`.

The examples below assume your cloned or extracted folder is at:

```text
C:\Projects\fabric-semantic-model-ai-readiness
```

Use your actual location if different. Choose an approved local location;
do not place customer reports inside this repository.

## 3. Add the skill to the project

Cloning or downloading the repository gives you the skill files, but your assistant
will not automatically discover them in the `skills` folder. Complete this
one-time setup for your chosen assistant before
asking it to run the full assessment.

In PowerShell, enter the local repository folder:

```powershell
Set-Location "C:\Projects\fabric-semantic-model-ai-readiness"
```

Copy the **whole skill folder**, not just `SKILL.md`, into your chosen assistant's
project skill location. In the same PowerShell window, run **only one** of these
destination selections, followed by the shared installation command:

**For GitHub Copilot CLI:**

```powershell
$skillRoot = ".github\skills"
```

**For Claude Code:**

```powershell
$skillRoot = ".claude\skills"
```

Then run this shared installation command. It stops if a copy is already present,
so it cannot silently overwrite a customized installation:

```powershell
$destination = Join-Path $skillRoot "semantic-model-ai-readiness"
if (Test-Path -LiteralPath $destination) {
    throw "A skill is already installed here. Review it before replacing it."
}
New-Item -ItemType Directory -Path $skillRoot -Force | Out-Null
Copy-Item -LiteralPath ".\skills\semantic-model-ai-readiness" `
    -Destination $destination -Recurse
Test-Path -LiteralPath "$destination\SKILL.md"
```

The final command should return `True`. The installed folder should include
`scripts` and `references`. This project-scoped installation applies when
your chosen assistant runs in this project. The installed folder is a separate
copy and does not update automatically when you update the repository. Review
any existing copy before replacing it; do not commit the duplicate installed
copy. See [GitHub's skill installation guidance](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills)
or [Claude Code's skill guidance](https://code.claude.com/docs/en/skills)
for other installation locations.

## 4. Choose your assessment scope

Choose your scope before running: provide a tenant and approved workspace ID(s).
For a specific model, provide its ID with one workspace; otherwise, omit model
IDs to assess all models in the named workspace(s). The report dropdowns filter
collected results; they do not search or scan additional workspaces.

For your first run, start with one model in an approved test workspace,
preferably using fictional data:

| Identifier | Required? | Where to obtain it |
|---|---|---|
| Tenant ID | Yes; one tenant per run. | Your Microsoft Entra tenant overview or your tenant administrator. |
| Workspace ID | Yes; provide one or more explicitly approved workspace IDs. | The workspace URL in Fabric/Power BI, or the workspace administrator. |
| Semantic-model ID | Optional; omit to assess all models in the named workspace(s). | The model's browser URL or the model owner. |

| What you want to assess | Scope to provide |
|---|---|
| One model | One workspace ID and one model ID. |
| Selected models in one workspace | One workspace ID and the selected model IDs. |
| All models in one workspace | One workspace ID; no model IDs. |
| All models in multiple workspaces | Multiple workspace IDs from the same tenant; no model IDs. |

**Multiple workspaces are supported.** They produce one combined report with a
model selector, while each model retains its workspace identity. Models are
collected sequentially; large scopes take longer, and inaccessible models or
workspaces remain explicit failures rather than disappearing from the results.
There is no validated tenant-scale benchmark; start small before widening scope.

**Current limit:** model-ID filtering works with exactly one workspace per run.
To select particular models across different workspaces, use separate runs and
output folders. Scanning every workspace in a tenant is not automatic; approve
and supply each workspace ID. Use separate runs for different tenants.

A common model URL has the form
`https://app.powerbi.com/groups/<workspace-id>/datasets/<model-id>`.
Use the model's actual identifiers, not a report ID or share link.

Before collection, confirm:

- You are authorized to assess every named workspace/model and persist its selected metadata,
  including the model's configured-by identity when returned by Power BI.
- Your account can retrieve each targeted definition. This API requires **read and write
  permission on the semantic model**; Build alone is insufficient, even though
  this assessment makes no model changes.
- Your organization permits the required API access/token consent and allows
  the metadata to enter the chosen AI assistant.

See the [permissions table](skills/semantic-model-ai-readiness/README.md#permissions-and-deployment-boundary).
Do not grant extra permissions automatically just to get past an error.
Tenant-wide/admin discovery is not required for this first assessment.

## 5. Sign in to the approved Microsoft tenant

Replace the placeholder and run this in PowerShell:

```powershell
az login --tenant "<your-tenant-id>" --allow-no-subscriptions
```

Complete the browser sign-in with your authorized work account. An Azure
subscription is not required for this metadata workflow.
This example uses interactive sign-in; service principals must follow the
organization's approved procedure.

Never paste access tokens, passwords or CLI token output into a conversation.

## 6. Start your chosen assistant in the project

From the repository folder in PowerShell, use the command for your assistant.

### GitHub Copilot CLI

```powershell
copilot
```

If GitHub authentication is needed, enter `/login` **inside Copilot CLI** and
follow its sign-in instructions. Review the project before accepting its trust
prompt.

### Claude Code

```powershell
claude
```

Follow the first-run browser sign-in instructions for your approved account.
If you need to sign in again, enter `/login` **inside Claude Code**. Review the
project before accepting its trust prompt. Type `/` and look for
`semantic-model-ai-readiness` in the available commands to confirm the skill
was discovered, then use the assessment prompt in step 7.

For either assistant, start a new session if you installed the skill while one
was running.

## 7. Ask for the completed assessment

### Prompts to expect

Your assistant may pause to ask a question or request permission. This does not
necessarily mean something has failed. Wording and frequency depend on your
assistant and organization settings.

| Prompt | What to check before responding |
|---|---|
| Trust this project | Confirm you opened the intended repository and trust its contents. |
| Run a command or read/write files | Check that the action relates to the installed skill, required tools or approved report folder. Local report files are expected; changes to Fabric models are not. |
| Confirm assessment scope and metadata handling | Check the tenant, workspace/model IDs, signed-in identity and output folder. Approval includes storing selected metadata such as configured-by identities, DAX and descriptions locally and allowing the chosen AI assistant to process it. |
| Ask for business context | Metric definitions and intended AI use can improve the review. You can say the context is unavailable; the report should explain the limitation instead of inventing an answer. |
| Request broader access or unexpected changes | Stop and review. A normal assessment does not query business rows, change models, request secrets, install software automatically or discover other workspaces. Admin discovery and governance collection require separate approval. |

You do not need to understand the internal JSON format or write review files.
The assistant handles those. Read the actual command and paths before approving;
if the action is unclear, ask the assistant to explain it. Do not select blanket
approvals or disable permission checks to avoid prompts.

The skill should reuse details and approvals already provided for the same run.
It should ask again if the scope, identity, metadata handling or output location
changes. Copilot CLI and Claude Code may still show their own tool-permission
prompts; the skill cannot suppress or approve those for you.

### Assessment prompt

Paste this into your chosen assistant, replacing all placeholders with approved
values. The same prompt works in Copilot CLI and Claude Code:

```text
Use the semantic-model-ai-readiness skill to assess this approved test model.

Tenant: <tenant-id>
Workspace: <workspace-id>
Model: <model-id>
Save the completed report under C:\ReadinessReports\test-001.

Confirm metadata persistence and AI-processing approval with me before collection.
Complete the automated checks and all eight assistant-review areas, identifying
anything you cannot assess. Return the final reviewed HTML report path.
Do not query business data, change models or run admin discovery.
```

For **all models in one workspace**, omit the `Model:` line and ask to assess
all semantic models in that workspace.

For **all models in multiple workspaces**, use this scope instead:

```text
Use the semantic-model-ai-readiness skill to assess all semantic models in
these explicitly approved workspaces and return one completed reviewed report.

Tenant: <tenant-id>
Workspaces: <workspace-id-1>, <workspace-id-2>
Save the completed report under C:\ReadinessReports\multi-workspace-001.

Confirm metadata persistence and AI-processing approval with me before collection.
Complete the automated checks and all eight assistant-review areas for every
captured model, and clearly report failed captures or review limitations.
Do not query business data, change models, discover other workspaces or run
admin discovery.
```

The assistant translates that list into repeated `--workspace` arguments.
For direct CLI users, the equivalent capture command from the repository root is:

```powershell
node ".\skills\semantic-model-ai-readiness\scripts\readiness.mjs" scan --tenant "<tenant-id>" --workspace "<workspace-id-1>" --workspace "<workspace-id-2>" --out "C:\ReadinessReports\multi-workspace-capture-001"
```

That direct command creates automated findings and evidence only; use the skill
prompt above for the completed assistant review. The initial HTML is explicitly
marked preliminary; it is not a completed AI review. After the assistant attaches
its review, it verifies the reviewed assessment before delivering the report.

Use an approved output location and a **new folder name for every run**.
The assistant may use separate new subfolders for capture and the reviewed report.
Read its requests before approving tools or metadata handling; do not enable
blanket tool approvals.

The assistant collects through Fabric APIs, reviews the evidence and generates
the report. You do not prepare model exports, questions files or recommendation
JSON. Optional business context can be provided in conversation.

## 8. Open your report

Open the **final reviewed `index.html`** path supplied by the assistant.
It opens directly in a browser without a server or additional installation.
Keep the supporting JSON in the approved location; most readers only need HTML.

Use the model review results, AI readiness review, scope panel and interactive
relationship map. The **How to read this report** tab explains each section.
If all eight assistant-review areas say **not reviewed**, you have capture-only
output, not the completed review requested above.

No score, certification or production approval is implied.
Store the report securely: it contains selected model metadata, including DAX
and returned AI instructions, even though no business rows were queried.

## If something stops the assessment

| Symptom | Next step |
|---|---|
| Skill is not found | Confirm `.github\skills\semantic-model-ai-readiness\SKILL.md` exists for Copilot CLI, or `.claude\skills\semantic-model-ai-readiness\SKILL.md` for Claude Code. Start your chosen assistant from this project and restart the session. |
| Sign-in or permission failure | Check the selected tenant, approved identity, API consent and model-definition access with your administrator. Do not send tokens to the assistant. |
| Output folder already exists | Choose a new run folder; the tool never overwrites earlier output. |
| Partial or failed capture | Review the explicit coverage gaps. Do not interpret missing evidence as a pass or automatically as a model defect. |

For alternate terminal hosts, direct CLI operation and optional admin discovery,
see the [usage guide](skills/semantic-model-ai-readiness/README.md).
