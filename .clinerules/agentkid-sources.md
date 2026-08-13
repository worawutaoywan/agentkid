# AGENTKID Sources (reference list — not a folder name)

IMPORTANT: "Sources", "Knowledge Sources", "knowledge source", "แหล่งอ้างอิง", or "เอกสารใน Sources"
refers to **this registered list**, not a directory named `knowledge` or `knowledge source` inside the workspace.
Do **not** run `find` for a folder with that name. Open the absolute paths / URLs listed below.

These paths and URLs were attached by the user in the AGENTKID Sources panel for this workspace.
When answering questions, analysing events, proposing actions, or drafting reports,
consult these sources first and cite the specific file, directory, or URL used.
Prefer facts from these sources over general assumptions when they conflict.

Workspace (cwd): `/Users/worawutaoywan/opendesk/cliai`

## Registered sources (2)

- **agentkid-paste-1786592051551.png** (file)
  - Absolute path: `/var/folders/ny/1df7g8p93dl6d21sqfq893qc0000gn/T/agentkid-paste-1786592051551.png`
- **agentkid-paste-1786592412431.png** (file)
  - Absolute path: `/var/folders/ny/1df7g8p93dl6d21sqfq893qc0000gn/T/agentkid-paste-1786592412431.png`

## Operating guidance

1. Read the absolute paths above with Read / appropriate tools — do not search the workspace for a "knowledge source" folder.
2. If a source is a directory, search within that directory for the most relevant documents.
3. For image sources (.png, .jpg, .jpeg, .jfif, .webp, …): if the active model supports vision, inspect the image; otherwise treat the absolute path as a reference and describe from context/OCR tools — do not claim you read binary pixels as plain text.
4. For PDF files: prefer MCP tools `extract_pdf_text` / `extract_pdf_metadata` / `get_pdf_page_count` with the absolute path (or URL). Do not claim you cannot read PDFs solely because they are binary.
5. For Office documents (.docx, .xlsx, .xls, …) and HTML pages: prefer MCP `convert_to_markdown` (markitdown) with the absolute path or URL. Prefer the absolute path given — do not re-search Desktop/Downloads for the filename alone.
6. For live web pages and interactive browser tasks: use Playwright MCP tools and/or `fetch_web_content` / `convert_to_markdown` on the URL. Cite the URL; do not invent contents from the title alone.
7. For URL sources that are direct PDF links, `extract_pdf_text` with `url` is preferred.
8. Sources often live outside the workspace (e.g. `~/Downloads`); that is intentional — use the absolute path as given.
9. If required information is missing from the sources, state the gap explicitly.
