# cPanel Deployment — Preserve Existing Data

This repo is Docker-first (`docker-compose.yml`, named `uploads` volume). On cPanel
there are **no named volumes**: persistence is the cPanel account filesystem under
`public_html/`. When you push an update ZIP, you must **not** overwrite user data.

## What the update ZIP must EXCLUDE

These are listed in `.cpanelignore` and are intentionally left out of the ZIP:

| Path | Why it is excluded |
|------|-------------------|
| `uploads/` | Static site assets (`logo.jpeg`, `backgound.webp`, favicons, OG image) **plus** all CMS user uploads in `uploads/media/`. Overwriting deletes previously uploaded images. |
| `.env` | This server's DB credentials (`NMC_DB_*`) and `SITE_URL`. Never bundle. |
| `db.sql` | Full schema + seed data including admin password hash. Import once via phpMyAdmin only. |
| `migrations/` | SQL migration files; not used at runtime. |
| `docker-compose.yml`, `Dockerfile`, `DOCKER.md`, `.dockerignore` | Docker-only, irrelevant on cPanel. |
| `.git/`, `.gitignore` | Git internals. |
| `docs/`, `plan/`, `tests/`, `.thumbnail`, `graphify-out/` | Dev artifacts. |
| `NMCclinic.zip` | Do not package the ZIP inside itself. |

## Build the update ZIP

Run from `C:\xampp\htdocs\NMCclinic` (PowerShell):

```powershell
powershell -ExecutionPolicy Bypass -File build-cpanel-update.ps1
```

Output: `NMCclinic-update.zip` in the project root.

The script reads `.cpanelignore`, copies only allowed files into a temp staging
folder, zips them, then cleans up. It does **not** touch `uploads/` or `.env`.

## Deploy on cPanel

1. Upload `NMCclinic-update.zip` to `public_html/` via cPanel File Manager (or FTP).
2. **Extract** it. It overwrites only application code files.
3. **Do not** re-import `db.sql` — that would reset the database and could clobber existing CMS content.
4. Verify the site loads and that CMS > Media still shows your previously uploaded images.
5. Delete `NMCclinic-update.zip` from `public_html/` after extraction (optional, keeps the account tidy).

## PHP limits (cPanel → MultiPHP INI Editor)

The app enforces a 5 MB upload cap in `cms/includes/media_helpers.php`. Make sure
server limits are at least that high:

- `upload_max_filesize` = `10M` (or higher)
- `post_max_size` = `10M` (or higher)

## Directory permissions

cPanel usually runs PHP as your account user (suPHP / PHP-FPM / FastCGI), not `www-data`.

- `public_html/uploads/media/` — `0755` (must be writable by PHP for new uploads)
- `public_html/uploads/` — `0755`
- Files — `0644`

Avoid `0777`.

## Persistence risks on cPanel

1. **No garbage collection.** `media_soft_delete()` only flags the DB row (`deleted_at`); the physical file stays in `uploads/media/`. Old images consume disk quota.
2. **Soft-deleted media leave orphan files.** Related tables use `ON DELETE SET NULL`, so the DB link is cleared but the file remains.
3. **Static assets are not in Git.** `uploads/*` is ignored. After a clean deploy you must manually re-upload `logo.jpeg`, `backgound.webp`, `og-default.jpg`, etc. if they are missing.

If you want those cleanup behaviors added (delete file on soft-delete, orphan GC, upload-folder `.htaccess` with `php_flag engine off`), let me know and I'll implement them.
