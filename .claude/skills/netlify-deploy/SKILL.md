---
name: netlify-deploy
description: Configure and deploy the Vite SPA and Functions to Netlify. Use for netlify.toml, functions, env vars and deploys.
---

# Netlify deploy
- `netlify.toml`: `[build] command = "npm run build"`, `publish = "dist"`, `[functions] directory = "netlify/functions"`, `node_bundler = "esbuild"`; redirect `/api/*` → `/.netlify/functions/:splat` (200); SPA fallback `/*` → `/index.html` (200); security headers (CSP allowing self, X-Content-Type-Options, Referrer-Policy).
- Functions are `.mts` modern format: `export default async (req: Request) => Response`.
- Env: set `ANTHROPIC_API_KEY` in Site settings → Environment variables (Functions scope). Local: `netlify dev` reads `.env`.
- Deploy: connect the GitHub repo in Netlify (build on push) or `netlify deploy --prod`.
