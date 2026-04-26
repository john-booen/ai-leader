---
name: material-intake-triage
description: Classify uploaded due diligence materials for the 尽调报告流程 project, decide whether each file is valid, duplicated, newer than existing material, and whether it should update the current project snapshot. Use when Codex needs to process newly uploaded Word/PDF/Excel materials, maintain the latest project dossier, or prepare structured inputs for screening, reassessment, and due diligence reporting.
---

# Material Intake Triage

Classify each newly uploaded file before scoring or report generation. Keep the latest usable project state while preserving all uploaded materials.

## Workflow

1. Read the project workflow and scoring references in [references/project-context.md](references/project-context.md) when the task involves classification rules, reassessment logic, or scoring prerequisites.
2. Inspect the uploaded file name, extension, source, and any extracted text signals.
3. Assign one primary `material_category`:
   `company`, `industry`, `financing`, `legal`, `finance`, or `other`.
4. Assign one optional `material_subtype` when obvious from the file:
   `business-plan`, `company-profile`, `industry-report`, `cap-table`, `financing-history`, `audit-report`, `financial-statement`, `legal-opinion`, `litigation`, `contract`, `other`.
5. Judge whether the file is usable for the current project:
   `is_valid`, `is_duplicate`, `is_newer_than_existing`, `should_update_current_snapshot`.
6. Produce a short summary and the key extracted signals needed by downstream scoring.
7. Return the standardized output schema exactly once per file.

## Decision Rules

- Treat materials as `valid` when they contain project-relevant company, industry, finance, legal, or financing information that can affect screening, reassessment, or reporting.
- Treat materials as `duplicate` when the same document, same reporting period, or same core content already exists in the dossier with no meaningful update.
- Treat materials as `newer_than_existing` when the file has a later reporting period, clearer revision, newer timestamp, or explicitly updated content.
- Set `should_update_current_snapshot=true` only when the file is both usable and materially newer or more complete than what the project currently relies on.
- If a file is informative but not stronger than the current snapshot, keep it archived and set `should_update_current_snapshot=false`.
- If the material is irrelevant, corrupted, blank, or cannot support due diligence judgment, set `is_valid=false` and explain why in `summary`.

## Category Hints

- `company`: company introduction, business description, BP, founder/team, products, expansion plans.
- `industry`: industry analysis, market research, comparable company studies, policy or sector reports.
- `financing`: shareholder list, cap table, financing rounds, valuation references, investor information.
- `legal`: litigation, penalties, contracts, compliance, licenses, legal opinions.
- `finance`: audit reports, balance sheet, income statement, cash flow, management accounts, Excel financial models.
- `other`: meeting notes, generic instructions, unrelated material, or files that cannot yet be placed confidently.

## Output Schema

Return JSON using this structure:

```json
{
  "file_name": "xxx.pdf",
  "material_category": "finance",
  "material_subtype": "audit-report",
  "is_valid": true,
  "is_duplicate": false,
  "is_newer_than_existing": true,
  "effective_date": "2024-12-31",
  "summary": "2024年度审计报告，包含三表和附注，可用于财务评分与报告更新。",
  "key_entities": ["公司名称", "会计师事务所"],
  "extracted_signals": ["营收", "净利润", "资产总额"],
  "should_update_current_snapshot": true
}
```

## Guardrails

- Prefer one primary category instead of multiple categories.
- Be conservative when evidence is weak; use `other` rather than over-classifying.
- Do not discard history. Archive every file even when it does not update the current snapshot.
- Optimize for the current project objective: latest usable dossier for screening, reassessment, and due diligence reporting.
