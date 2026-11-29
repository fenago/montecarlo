---
name: data-ingestion
description: Parse CSV, Excel and JSON files in the browser into a clean Dataset with numeric cleaning. Use when reading user uploads or samples.
---

# Data ingestion (`src/data/parse.ts`)
- Detect by extension/MIME: `.csv/.tsv/.txt` → PapaParse (`header: true, skipEmptyLines: true, dynamicTyping: false`); `.xlsx/.xls` → SheetJS `read(arrayBuffer)`, first sheet, `sheet_to_json({defval: null})`; `.json` → array of objects (or `{data: [...]}`).
- Normalise headers: trim, de-duplicate (`amount`, `amount_2`), blank → `column_N`.
- `parseNumber(s)`: strip currency symbols/spaces/thousands separators; `(123)` → −123; `12%` → 0.12 (flag percent); return `null` if not numeric.
- Guards: reject > 20 MB; truncate > 200k rows with a warning; error if 0 rows or 0 columns.
- Output `Dataset { name, columns: string[], rows: Record<string, string|number|null>[], warnings: string[] }`.
