# Organiser draft: Phase 3 reorganisation

Goal: move the Vite/React app into `frontend/`, add a `backend/` that starts and answers `/api/v1/health`, and add an empty `shared/`. This is pure moves plus path and config fixes, with **no behaviour change**. It lands as a single commit (`chore: split into frontend/ and backend/`) before any Phase 4 work.

What I found: the app has **no path aliases**. `index.html` uses `/src/main.tsx`, which is resolved from the Vite root, so it keeps working after the move. The tests import with relative paths only and never read files from disk. Tailwind 4 scans from the Vite root, so after the move it scans `frontend/` only, which is what we want. The `.gitignore` patterns `node_modules` and `dist` have no leading slash, so they match at any depth. `test_case/` and `import file/` are untracked, and no code references them.

## Tasks
1. Baseline (before any change): run `npm ci`, `npm test` (14/14), `npm run typecheck`, then `npm run build`. Save `ls -l dist/assets` to the scratchpad.
2. Make the moves with `git mv` (list below). Then run `rm -rf node_modules dist` at the root.
3. `frontend/vite.config.ts`: add `server: { proxy: { '/api': 'http://localhost:8000' } }`. Change nothing else. `tsconfig.json` needs **no edit**: `include: ["src","vite.config.ts"]` is relative and still correct, and we do not add path aliases because none are needed.
4. Root `.gitignore`: add `.venv/`, `__pycache__/`, `*.pyc` and `.pytest_cache/`.
5. Backend skeleton:
   `cd backend && uv init --app --no-readme --python 3.12 --name retailtwin-backend`, then delete the generated `main.py`.
   `uv add fastapi uvicorn` and `uv add --dev pytest httpx`. Commit `pyproject.toml`, `uv.lock` and `.python-version`.
   - `backend/app/__init__.py`: empty.
   - `backend/app/main.py`: `app = FastAPI(title="Retail Twin API")`, then `app.include_router(v1.router)`.
   - `backend/app/api/__init__.py`: empty. `backend/app/api/v1/__init__.py`: `router = APIRouter(prefix="/api/v1")` with `@router.get("/health") -> {"status": "ok"}`. The Backend dev adds the import routes to this router, or adds a sub-router here.
   - `backend/tests/test_health.py`: one test that uses `TestClient` and expects 200 and `{"status":"ok"}`.
   - No CORS: the browser only calls `/api` through the Vite proxy, which is same-origin.
6. Add `shared/.gitkeep`. The Backend dev generates `shared/geometry.schema.json` later.
7. Update `README.md`: the run commands below, a new architecture tree (`frontend/src/...`, `backend/app/...`, `shared/`), and fix the Import bullet (PDF preview is **not** working today; see AUDIT #7). Also change "no backend" to "local FastAPI backend for import only".
8. Verify (see below), then commit.

## Move list (`git mv`, all at 100% similarity)
```
index.html  package.json  package-lock.json  tsconfig.json  vite.config.ts  src/   ->  frontend/
```
Everything else stays at the root: `README.md`, `.gitignore`, `skills-lock.json` (agent tooling, not app code), `docs/`, `import file/` (reference screenshots, untracked), `test_case/` (original samples, untracked, read-only), and later `fixtures/` (QA owns it). `CLAUDE.md` and `context-log/` sit in the parent folder, outside the repo.

## Run commands (two terminals; no root package.json and no `concurrently`)
```
cd backend  && uv sync && uv run uvicorn app.main:app --reload --port 8000
cd frontend && npm ci  && npm run dev      # http://localhost:5173, /api -> :8000
tests:  (cd frontend && npm test)   (cd backend && uv run pytest)
```
Node 22: `export PATH=~/.local/node-v22.23.5-darwin-arm64/bin:$PATH`.

## How I check that nothing changed
- `git diff -M --stat HEAD`: every file under `frontend/` shows as a rename with no content change, except `vite.config.ts` (the proxy lines only). The other changed files are `.gitignore`, `README.md` and the new `backend/` and `shared/` files.
- `cd frontend && npm test` gives 14/14, `npm run typecheck` is clean, and `npm run build` succeeds. `ls -l dist/assets` must match the baseline: same file names (content hashes) and sizes. If the hashes differ only because of path changes, the sizes must still match within a few bytes.
- `cd backend && uv run pytest` gives 1 passed. With both servers running, `curl localhost:8000/api/v1/health` and `curl localhost:5173/api/v1/health` (through the proxy) both return `{"status":"ok"}`.
- Screenshot check: run `npm run dev`, load the sample store (24×16) and open the editor. The 2D view must match `import file/positive_2d.jpg` (24.0 m × 16.0 m, the five zones, entrance and exit, preferred path). The 3D view must match `positive_3d.jpg` (3.2 m walls, door and window cut-outs, pillars, coloured shelves). The dev port stays 5173 and the origin is unchanged, so the localStorage autosave still loads.

## Files I create or edit (after the move)
Edit: `frontend/vite.config.ts`, `.gitignore`, `README.md`. Create: `backend/pyproject.toml`, `backend/uv.lock`, `backend/.python-version`, `backend/app/__init__.py`, `backend/app/main.py`, `backend/app/api/__init__.py`, `backend/app/api/v1/__init__.py`, `backend/tests/test_health.py`, `shared/.gitkeep`. After the commit, the Backend dev owns `backend/app/**`. I hand `README.md` over to the Lead.

## New dependencies (backend only; all permissive)
- fastapi (MIT, about 0.5 MB, plus starlette BSD-3 and pydantic MIT with pydantic-core about 5 MB): the web framework the user chose.
- uvicorn (BSD-3, about 0.3 MB): the dev server. I use the plain package, not `[standard]`, to keep it small.
- pytest (MIT, about 3 MB) and httpx (BSD-3, about 0.5 MB), dev only: the tests and `TestClient`.
- `python-multipart` (Apache-2.0) is needed for upload routes. The Backend dev adds it together with `/import/parse`, not me.
- Frontend: none.

## Hand-offs
- I need: the Lead's go-ahead on this layout, and a clean tree (nobody else editing files during the move).
- I deliver: a running skeleton and the commit hash. Backend gets `backend/` (with uv and the health route). Frontend gets `frontend/` (with the proxy). QA gets the run and test commands and creates `fixtures/`.

## Risks and open questions for the Lead
1. `import file/` has a space in its name, so always quote it. Should it go into `.gitignore` (it holds screenshots and agent prompts), or stay untracked as it is now?
2. `test_case/`: should we commit it (as QA copies in `fixtures/`), or is it client data under the NDA? It is a SpacePlanner "My First Plan" demo, and I assume it is safe, but please confirm.
3. Anyone with a local `node_modules` at the root must reinstall it in `frontend/`. Any open branches will need a rebase with rename detection. `main` has none, so the risk is low.
4. `typescript@^7` and `vite@^8` are pinned by `package-lock.json`. `npm ci` keeps them exactly the same; do not run `npm install`.
