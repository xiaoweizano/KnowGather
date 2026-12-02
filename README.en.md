<div align="center">

<img src="build/icon.png" width="128" alt="拾知 KnowGather">

# 拾知 · KnowGather

**A local-first personal knowledge manager for the desktop**

[简体中文](README.md) · [English](README.en.md)

![Platform](https://img.shields.io/badge/platform-Windows-2ea44f)
![Electron](https://img.shields.io/badge/Electron-45-47848F)
![Vue](https://img.shields.io/badge/Vue-3-42b883)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![License](https://img.shields.io/badge/license-GPL--3.0-blue)

</div>

---

## What is KnowGather

KnowGather (拾知, *shízhī*) is a personal knowledge manager for the desktop that treats daily journaling and long-term collecting as one workflow. The journal is the everyday writing surface; the library keeps what is worth retaining; either can be promoted into the other at any time. Everything is stored on your machine and never passes through a server.

The name says what it does: scattered daily notes are meant to **gather** in one place.

## Screenshots

| ![Home](screenshots/home.png) | ![Journal](screenshots/journal.png) |
|:---:|:---:|
| **Home** · activity heatmap, today-at-a-glance, companion | **Journal** · filed by date, template-driven daily writing |
| ![Library](screenshots/library.png) | ![Full-text search](screenshots/search.png) |
| **Library** · categories, tags, favourites, recents | **Full-text search** · snippets, fielded syntax |
| ![Editor](screenshots/editor.png) | ![Dark mode](screenshots/editor-dark.png) |
| **Editor** · math, diagrams, code highlighting, backlinks | **Dark mode** · five accents, light / dark themes |
| ![Find and replace](screenshots/find-replace.png) | ![AI assistant](screenshots/assistant.png) |
| **Find & replace** · case, whole word, one or all at once | **AI assistant** · tool-calling with cards and permission modes |
| ![Tasks](screenshots/tasks.png) | ![Attachments](screenshots/attachments.png) |
| **Tasks** · checkbox items aggregated from documents and journals | **Attachments** · one place for images and files, orphan cleanup |
| ![Trash](screenshots/trash.png) | ![Settings](screenshots/settings.png) |
| **Trash** · deletions land here first, cleared after 30 days | **Settings** · themes, fonts, shortcuts, data and backups |
| ![Quick capture](screenshots/quick-capture.png) | |
| **Quick capture** · global shortcut; append to the journal or start a document | |

## Features

**Journal**
- Entries are filed by local date — editing an old entry does not move it to today
- Seven built-in templates: daily review, meeting notes, weekly report, project retro, reading notes, personal plan, free writing
- Backdate entries; promote an entry into a library document while keeping the link
- Imports infer the entry's date from the file or folder name
- Global quick-capture shortcut: append to today's entry or start a new document
- Daily writing reminder (system notification) and daily character/entry/streak goals
- One-click weekly/monthly/yearly review draft built from your stats

**Library**
- Categories (drag to reorder), tags and favourites; filter by favourites or by tag from the sidebar
- Full-text search across titles, tags and body text, with a snippet from the matching passage
- Search syntax: `tag:`, `category:`, `is:favorite`, `kind:`, `before:`/`after:`, `"exact phrase"`, ranked by field
- Save searches as smart views
- `[[internal links]]` with a backlinks panel; journal↔document links are clickable
- Create documents from journal entries, or move them between categories
- Deleted documents and entries go to the trash first, cleared automatically after 30 days or on demand

**Editor**
- Tiptap / ProseMirror, true WYSIWYG with Markdown input shortcuts
- Math, Mermaid diagrams, callouts, toggles, columns
- Tables (add/remove rows and columns), images, attachments
- Code blocks with syntax highlighting (JS/TS, Python, shell, SQL, HTML/CSS and more)
- Paste or drop images to insert them, including screenshots straight from the clipboard
- Heading folding, block numbering, selection toolbar
- Find and replace (Ctrl+F): match case, whole word, one at a time or all at once
- Clicking an attachment opens it in the system default application
- Autosave with conflict detection; unsaved-changes guard on close
- Version history: every save keeps the previous version (up to 20), with preview and restore
- Export a single document as Markdown or PDF
- Persistent block ids: reference a paragraph in another document, or embed a read-only snapshot
- Drag handle to reorder blocks; footnote markers with Markdown round-trip

**AI assistant (tool-calling)**
- Works with any OpenAI-compatible endpoint or the Anthropic Messages API (DeepSeek, Moonshot, OpenRouter, Ollama, self-hosted gateways, …)
- **The model calls tools on its own** — no scope form to fill in. Say “summarise this week's journals” and it resolves the week's date range itself, lists and reads the entries, writes the report, and files it in the library if you ask
- Four tool groups, 17 tools:

  | Group | Tools |
  |---|---|
  | Knowledge base | `list_journals` `read_journal` `list_documents` `search_documents` `semantic_search` `read_document` `list_categories` `create_document` `update_document` `append_journal` `create_journal` |
  | Workspace files | `list_dir` `read_file` `search_files` `write_file` |
  | Shell | `run_command` |
  | Web | `fetch_url` |

- Semantic search: an optional OpenAI-compatible embeddings model builds a local vector index; falls back to keywords when unconfigured or unavailable

- Three permission modes: **confirm everything** (default: every call asks), **block the dangerous ones** (reads run silently; writes and commands still ask), **fully automatic** (writes and commands run without asking)
- Sixteen destructive command patterns (`rm -rf`, `git push --force`, `curl | sh`, …) always require confirmation, in every mode
- Path escapes, symlink escapes and private-network addresses (SSRF) are rejected
- Three-column workbench: conversation history, a transcript with expandable tool cards, and a workspace panel
- Replies render as Markdown (headings, lists, code, tables)
- Attach the open document as context so the assistant can polish or reorganise it directly
- Conversation history and custom templates live in the data folder, not the browser cache

**Other**
- Activity heatmap on the home page (edits per day, past year)
- Today-at-a-glance card in the navigation rail (characters, entries and streak, one click to today's journal)
- Companion mascot (fifteen to choose from, or upload your own image; shown on the home page)
- Tasks panel: checkbox items from documents and journal entries, with a show-completed toggle
- Attachment library: images and files in one place, filter by unreferenced and clean them up
- Five accent colours, light/dark themes, focus mode, custom fonts
- Every application shortcut can be rebound
- Imports `.txt` `.text` `.log` `.md` `.markdown` `.mdown` `.docx` `.pdf` `.html`, from files, folders or `.zip` archives
- In-app web clipping: paste a URL and save the readable body as a document
- Markdown folder (vault): export keeps the folder structure; import picks up edits and keeps conflict copies
- Sync folder: point at a OneDrive / Syncthing directory and sync two devices both ways; deletions go to the trash, concurrent edits keep conflict copies
- Exports the whole database as a single JSON file
- Full backup: one file with documents, journals, categories and every attachment, restorable on another machine
- Automatic backups: periodic snapshots, keeping the latest seven
- Windows installer; macOS/Linux packaging targets are configured and built unsigned by GitHub Actions
- In-app update: downloads the installer to a temp folder and hands it to the OS installer only after you confirm
- Links and `window.open` are refused and handed to the system browser; production builds ship a Content Security Policy

## Stack

| Layer | Choice |
|---|---|
| Desktop shell | Electron 45 |
| Front end | Vue 3 + TypeScript (strict) + Vite |
| State | Pinia |
| Editor | Tiptap 3 / ProseMirror |
| Tests | Vitest (484 tests) |
| Packaging | electron-builder (NSIS) |

## Development

```bash
pnpm install

pnpm dev          # dev environment
pnpm typecheck    # typecheck both tsconfig projects
pnpm test:run     # full test suite
pnpm build        # compile into out/
```

Packaging:

```bash
pnpm package:win  # Windows installer (NSIS)
pnpm package:dir  # unpacked directory only
```

## Where the data lives

Everything sits in Electron's `userData` directory (`%APPDATA%\shizhi\` on Windows):

| File | Contents |
|---|---|
| `shizhi-documents.json` | Index: metadata and search text for every document, journal and category |
| `shizhi-records/` | Bodies and retained versions of each document and journal (one file per record) |
| `shizhi-settings.json` | App settings (never the API key) |
| `shizhi-ai.json` | Provider config (the key is encrypted with the OS keystore) |
| `shizhi-ai-conversations.json` | Assistant conversation history |
| `shizhi-journal-templates.json` | Custom journal templates |
| `shizhi-saved-searches.json` | Saved search views |
| `shizhi-embeddings/` | Local semantic-search vector index |
| `shizhi-sync-state.json` | Folder-sync device state |
| `shizhi-activity.json` | Editing activity |
| `attachments/` | Images and files |
| `backups/` | Automatic snapshot folders |

Writes go through a temporary file and an atomic rename, so a crash never leaves a half-written database. A single-file database from an older build (schema 2) is upgraded on first launch, with the original kept as `.v2.bak`.

## Known limitations

- macOS/Linux targets are configured and built by CI, but the installers are unsigned and notarization is not configured; Windows builds are unsigned too. The first launch needs a manual allow
- There is no sync server; folder sync relies on a directory service you already use, and **the data in that folder is plaintext**. Permanent purge does not propagate to other devices
- Semantic search only supports OpenAI-compatible embeddings endpoints; under the Anthropic protocol it falls back to keywords
- PDF import only reads the text layer (scans report that nothing could be extracted); web clipping keeps text and links but does not download remote images
- A block embed is a read-only snapshot taken when it was inserted; re-insert it after the source changes
- The assistant needs your own endpoint and key — no model service is bundled

## Disclaimer

- **Back up your data.** This software is provided “as is”, without warranty of any kind, express or implied, including but not limited to the warranties of merchantability, fitness for a particular purpose and non-infringement. The authors are not liable for any direct, indirect, incidental or consequential loss arising from the use of, or inability to use, this software.
- **Your data lives only on this machine.** There is no server, no account and no cloud backup. Automatic snapshots live in the same data folder and are lost with the disk; export a full backup from Settings → Data to another device regularly.
- **Folder sync writes plaintext data into the directory you choose.** That directory is transmitted and stored by whatever drive/sync tool you picked; do not point it at a service you do not trust.
- **Markdown vault exports and backups are not encrypted.**
- **The AI assistant sends content to a third party you configure.** While the assistant is in use, the conversation and whatever the tools read (journal text, document text, file contents, command output) are sent to the provider behind the endpoint you entered. How that provider stores and uses the content is outside this project's control. Judge for yourself before using it on sensitive material, or point it at a local model instead.
- **The AI assistant can read and write files and run commands.** A model can be wrong, or be steered by a prompt injection, into modifying, overwriting or deleting files. The default mode is “confirm everything”; **running “fully automatic” on important directories is not recommended**. Damage caused by operations you approved is your responsibility.
- **AI output is not authoritative.** Generated text may be factually wrong, outdated or inappropriate, and is not professional advice of any kind (legal, medical, financial, …). Verify before relying on it.
- **`fetch_url` reaches the public web.** Fetched pages are unreviewed and carry a prompt-injection risk — a page may contain instructions aimed at the model. Private-network addresses are blocked, but the reliability of external content cannot be guaranteed.

## Credits

The app icon and the companion mascots come from the project's own design. Editing, math and diagrams build on Tiptap / ProseMirror, KaTeX and Mermaid and their communities; each remains under its own licence.

## License

GPL-3.0 — see [LICENSE](LICENSE).
