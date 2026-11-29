<div align="center">
  
# 🎓 Zertainity

**An intelligent, AI-powered student career-guidance platform built for Indian Class 10th and 12th students.** <br />
*Discover, navigate, and solidify educational pathways with confidence and clarity.*

[![Vite](https://img.shields.io/badge/Vite-6.4.3-646CFF.svg?style=for-the-badge&logo=vite)](https://vitejs.dev/)
[![React](https://img.shields.io/badge/React-19.2.8-61DAFB.svg?style=for-the-badge&logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8.3-3178C6.svg?style=for-the-badge&logo=typescript)](https://www.typescriptlang.org/)
[![Supabase](https://img.shields.io/badge/Supabase-Database-green.svg?style=for-the-badge&logo=supabase)](https://supabase.com/)
[![Live App](https://img.shields.io/badge/Live_App-zertainity.in-0ea5a4.svg?style=for-the-badge&logo=googlechrome)](https://www.zertainity.in)

</div>

---

## 🏛️ Platform Architecture

Zertainity operates on a highly robust architecture designed to evaluate students, parse extensive catalog data, and output personalized pathways.

```mermaid
graph TD
    A[Student Interface] -->|Start Assessment| B(Psychometric Quiz Engine)
    B -->|Calculate Interest Scores| C(RIASEC Evaluator)
    C -->|Fetch Matches| D[(Careers Catalog)]
    D -->|Produce Roadmaps| E(Personalized Pathway Viewer)
    E -->|Generate PDF| F(Playwright PDF Service)
    G[Admin Dashboard] -->|Audit Catalogs & RBAC| D
    G -->|View Analytics| H[(Supabase Database)]
```

---

## ✨ Core Features

*   **🧠 AI-Powered Career Assessments**: Dynamic, structured quizzes mapping student RIASEC interest profiles directly to real-world career paths.
*   **🛣️ Detailed Career Roadmaps**: Step-by-step educational routes mapping secondary school choices to college degrees and professional roles.
*   **📚 Careers & Exams Catalog**: A single source of truth containing 100+ actively monitored career tracks and competitive exams in India.
*   **🏫 Integrated College Index**: Detailed institutional listings mapping universities, courses, and cutoffs.
*   **🛡️ Advanced Admin Dashboard**: Secure role-based access control (RBAC) panel for auditing data sources, content operations, and analytics.

---

## 🛠️ Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, Vite 6, TypeScript |
| **Styling** | Tailwind CSS, shadcn/ui (Radix UI), Framer Motion |
| **State Management** | TanStack React Query (v5) |
| **Backend & Auth** | Supabase (PostgreSQL, Edge Functions, RLS) |
| **PDF Generation** | Playwright, WeasyPrint |

---

## 🚀 Getting Started

### Prerequisites
*   **Node.js** ≥ 20.19.0 (LTS)
*   **npm** ≥ 9

### Local Installation

1.  **Clone the Repository**:
    ```bash
    git clone https://github.com/rdp12356/zertainity.git
    cd zertainity
    ```

2.  **Install Project Dependencies**:
    ```bash
    npm install
    ```

3.  **Configure Environment Parameters**:
    Copy the sample environment file and insert your publishable Supabase credentials:
    ```bash
    cp .env.example .env
    ```

4.  **Launch Vite Dev Server**:
    ```bash
    npm run dev
    ```
    The application will be accessible at [http://localhost:5173](http://localhost:5173).

### Environment Variables & Server-Side Secrets

> [!CAUTION]
> Keep frontend `VITE_*` variables strictly separated from server-side secrets. Any `VITE_*` variable is compiled into public browser JavaScript; **never** expose `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `AUDIT_HASH_SECRET`, `PDF_SERVICE_SECRET`, or LLM provider keys with a `VITE_` prefix. Presence in `.env.example` or this checklist documents configuration requirements only—verify live deployment state per target environment.

#### Frontend Build Variables (Vite / Vercel)

| Variable | Requirement | Purpose |
| :--- | :--- | :--- |
| `VITE_SUPABASE_URL` | Required | Supabase project URL for client auth & queries |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Required | Supabase anon/publishable client key |
| `VITE_ADSENSE_CLIENT_ID` | Optional | AdSense client ID (`ca-pub-...`; omit on staging/preview) |
| `VITE_SENTRY_DSN` | Optional | Sentry browser DSN for error reporting |
| `VITE_SENTRY_RELEASE` | Optional | Sentry release identifier |

#### Supabase Edge Function Secrets (`supabase secrets set --project-ref <REF>`)

| Variable | Requirement | Consumers / Notes |
| :--- | :--- | :--- |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Auto-injected | Provided automatically by Supabase runtime |
| `AUDIT_HASH_SECRET` | Optional (Recommended) | `delete-own-account` — keyed HMAC-SHA256 deletion tombstones (`anon:<uuid>` fallback if unset) |
| `RESEND_API_KEY` | Conditional / Required | Required by `send-notification` & `test-email-sender`; best-effort in `delete-own-account` |
| `INITIAL_ADMIN_EMAIL` | Required (bootstrap) | `setup-admin` — exact email permitted to claim first admin role |
| `OPENROUTER_KEY_1` | Required for AI narration | `explain-analysis` (single provider) and slot 1 of `support-chat` |
| `OPENROUTER_KEY_2`..`OPENROUTER_KEY_6`, `NVIDIA_API_KEY`, `GEMINI_API_KEY` | Optional fallback chain | `support-chat` multi-provider failover (at least one LLM key required) |
| `PDF_SERVICE_SECRET` | Required | `generate-pdf` — fails closed (`503`) if unset; must match upstream PDF services |
| `PRIMARY_PDF_SERVICE_URL`, `FALLBACK_PDF_SERVICE_URL` | Optional (Prod: Required) | `generate-pdf` upstream URLs (default `http://localhost:8001/generate-pdf` & `:8000`) |
| `RENDER_TIMEOUT` | Optional | `generate-pdf` upstream request timeout in ms (default `12000`) |
| `ALLOWED_ORIGINS` | Optional (Staging: Required) | `_shared/cors.ts` CSV list of extra allowed origins beyond production defaults |

#### PDF Microservices Environment (`zertainity-pdf-service/` & `backend/`)

| Variable | Requirement | Service & Behavior |
| :--- | :--- | :--- |
| `PDF_SERVICE_SECRET` | Required | Both services — fails closed (`503`) if unset; verified with constant-time comparison |
| `CORS_ORIGINS` | Optional (Staging: Required) | Both services — CSV allow-list (default `https://www.zertainity.in,https://zertainity.in`; `*` ignored) |
| `MAX_CONCURRENT_RENDERS`, `MAX_PDF_OUTPUT_BYTES`, `RENDER_TIMEOUT` | Optional | Node Puppeteer concurrency (`3`), PDF size cap (`15 MiB`), timeout (`25000 ms`) |
| `PUPPETEER_EXECUTABLE_PATH` | Optional | Node Puppeteer custom Chromium binary path |
| `PDF_LINEARIZE` | Optional | Python FastAPI (`backend/main.py`) linearize output when `1`/`true`/`yes` |

#### Secret Generation, Rotation & Safe Verification

- **Generate high-entropy secrets (`AUDIT_HASH_SECRET`, `PDF_SERVICE_SECRET`)**: Run `openssl rand -hex 32` (or `[Convert]::ToHexString((1..32 | ForEach-Object { Get-Random -Maximum 256 }))` / `RandomNumberGenerator` in PowerShell). Never reuse the same secret between `AUDIT_HASH_SECRET` and `PDF_SERVICE_SECRET`, or across staging and production.
- **Rotation (`PDF_SERVICE_SECRET`)**: Set a new secret on standby PDF instances or coordinate updating both PDF services and `supabase secrets set --project-ref <REF> PDF_SERVICE_SECRET=...` during a brief maintenance window.
- **Rotation (`AUDIT_HASH_SECRET`)**: Safe to rotate cleanly via `supabase secrets set --project-ref <REF> AUDIT_HASH_SECRET=...`; existing audit tombstones remain stored as non-reversible HMAC digests, and new deletions use the new key.
- **Verify presence without exposing values**:
  ```bash
  # Lists secret names and SHA-256 digests only (never prints plaintext values)
  supabase secrets list --project-ref <REF>
  ```

---

## 👥 Project Credits & Attribution

**Zertainity**
An educational discovery and career-guidance platform.

* **Original Idea & Concept:** Viney Ragesh
* **Development, Modifications & Implementation:** Johan Manoj ([rdp12356](https://github.com/rdp12356))

---

## 📄 Repository Documentation Links

> [!IMPORTANT]
> Please review our guidelines and standards before editing source code or proposing changes.

*   📖 **[STAGING_SETUP_RUNBOOK.md](./docs/STAGING_SETUP_RUNBOOK.md)**: Step-by-step staging provisioning, isolated PostgreSQL validation, and rollback procedures.
*   📖 **[AGENTS.md](./AGENTS.md)**: Workspace configuration and rules for AI assistants.
*   📖 **[DESIGN.md](./DESIGN.md)**: Visual identity guidelines and design system specifications.
*   📖 **[CONTRIBUTING.md](./CONTRIBUTING.md)**: Contribution guidelines and local testing setup.
*   📖 **[CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)**: Community rules and standard pledges.
*   📖 **[SECURITY.md](./SECURITY.md)**: Vulnerability disclosure policies.

---

<div align="center">
  <i>Proprietary — All Rights Reserved © 2026 Zertainity. See <a href="./LICENSE">LICENSE</a>.</i>
</div>
