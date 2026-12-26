# Changelog

All notable changes to the **BigQuery Data View** extension are documented here.

---

## 0.7.0

- **New** - Variables in queries (Issue #69). Define them in the setting `vscode-bigquery.variables` and use them as `${name}` anywhere in a `.bqsql` file or notebook, including dataset and table names. They are also understood by the live diagnostics, column suggestions, `*` expansion and Format Document. A query with a variable that isn't defined is not executed.
- **New** - Setting `vscode-bigquery.page-size` with the number of rows per page (1 to 1000, default 50) in query results, table previews and notebooks (Issue #40).
- **Fix** - "Next page" no longer skips rows when BigQuery returns fewer rows than the page size, which happens with very large rows.
- **Fix** - Triple-quoted strings (`"""` and `'''`) no longer break the syntax highlighting of the code that follows them (Issue #88).
- **Fix** - Block comments (`/* */`) are now highlighted as comments.

## 0.6.1

- **Fix** - Run Query could appear to do nothing after a window reload with a results panel left open (Issue #92). Closed panels are no longer reused, a panel that stopped responding is replaced, and restored panels without saved results show a message instead of staying on "Loading...".
- **Fix** - Results could be lost when the panel page loaded slowly (e.g. Remote-SSH), because they were sent before the page was listening.
- **Fix** - Restored results panels handled Copy / Open / Download actions twice.
- **Fix** - When two queries run in the same panel, a slower older query no longer replaces the results of the newer one.
- **Change** - Run Query now shows a message when there is no active SQL editor, when the panel can't be loaded, and when the panel was closed before the query was submitted (with an option to show the results without running the query again).
- **Fix** - The Visualization tab reports that a query is still running instead of "No columns available".

## 0.6.0

- **Fix** - Nested arrays (arrays inside arrays of structs, repeated records inside structs) now line up with their column headers. Inner-table cells carry explicit widths derived from the header columns, including cells that span several columns.
- **Fix** - Column widths take nested-table content into account, so values inside arrays of structs are no longer squeezed into header-only widths.
- **Fix** - The CSV / JSONL / Pub/Sub buttons in the results panel triggered all three actions at once (missing `break` in the command dispatcher).
- **New** - Hovering a text cell whose value is clipped shows a small toolbar: **Copy** puts the full value on the clipboard, **Open** opens it in a new editor tab (JSON values get JSON highlighting). Works in the results panel, table preview and notebook outputs, including cells of nested tables.
- **New** - **Format Document** / **Format Selection** for `.bqsql` files (BigQuery dialect via sql-formatter). Keyword case is configurable with `vscode-bigquery.format.keyword-case` (default `upper`).
- **New** - Typing `*` (or `alias.*`) in a SELECT list offers to expand it into the explicit column list of the FROM/JOIN sources; accept with Tab or Enter, Escape keeps the star.
- **New** - Pressing Enter inside a SELECT list opens the column suggestions automatically (`vscode-bigquery.suggest-on-new-line`, default on), so no Ctrl+Space is needed. On macOS, VS Code's built-in alternative shortcut for Trigger Suggest is `⌥Esc`.
- **Change** - Default editor settings for `.bqsql`: inline (AI ghost-text) suggestions are off so the schema-aware suggest widget is what you see, quick suggestions are on inside backtick identifiers, and word-based suggestions are off. Override any of these under `[bqsql]` in your settings.
- **Dev** - `grid_render/harness/index.html` renders the wasm grid against the JSON fixtures with a mocked BigQuery endpoint (see the file header for how to run it).
- **Dev** - The table renderer crate is now a patched local copy under `grid_render/website_component_table` (Cargo `[patch]`), so the grid builds offline and the nested-array fixes live in this repository until they are upstreamed.

## 0.5.1

- **Fix** - Included `location` parameter in `getQueryResults` API request (Issue #90).

## 0.5.0

### BigQuery Notebooks are here! 🎉

A brand-new cell-based workflow for BigQuery SQL — right inside VS Code.

Create **`.bqnb`** notebook files to organize, execute, and visualize BigQuery queries in a familiar notebook interface.

#### What you can do

- **Write SQL in cells** with full syntax highlighting, code completion, and live diagnostics — the same language features available in `.bqsql` files.
- **Execute cells individually** and see results inline with a high-performance data grid.
- **Visualize results** with built-in Chart.js charts (Bar, Line, Scatter, Pie, Doughnut) directly in cell outputs.
- **Inspect job metadata** per cell — bytes processed, timing, statement type, and more.
- **Export from notebooks** — Download CSV, Download JSONL, and Send to Pub/Sub are all available from cell outputs.
- **Multi-statement scripts** are supported — child jobs are split into separate outputs automatically.

#### Getting started

1. Open the **BigQuery** activity bar and click the **Create Notebook** button in the Explorer toolbar, or run the command **`BigueryView: Create New Notebook`**.
2. Write a BigQuery SQL query in the first cell.
3. Click the **Run** button on the cell (or use the notebook toolbar).
4. Results appear inline — switch between the **Results**, **Chart**, and **Job Info** tabs.

### Other changes

- **Copilot Chat integration** — use `@bigquery` in GitHub Copilot Chat for schema-aware SQL assistance. Try `/explain`, `/optimize`, and `/schema` commands.
- **Search** — press `Ctrl+Shift+F10` (`Cmd+Shift+F10` on macOS) to search datasets, tables, and columns across your projects using the Dataplex Catalog API.
- **Job History panel** — browse recent BigQuery jobs, filter to your own, and open any job's SQL in a new editor.
- **Open DDL** now supports routines (procedures/UDFs) and ML models in addition to tables and views.
- **Create Query** on ML models generates `ML.PREDICT`/`ML.FORECAST` templates.
