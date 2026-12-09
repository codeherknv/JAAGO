# JAAGO — Civic Redressal & Ward Accountability Platform

**JAAGO** is a geospatial civic issue reporting, field verification, and ward accountability web application built for Bengaluru pilot wards. It connects citizens, ward-level field officers, and administrators around transparent ticket lifecycles, GPS-verified resolution proof, and Service Level Agreement (SLA) tracking.

---

## Key Features

- **Citizen Portal**
  - Submit geo-tagged complaints with category selection (`Roads`, `Sanitation`, `Streetlights`, `Water Supply & Drainage`, `Others`), duplicate proximity detection (`/api/complaints/nearby`), and server-signed image uploads via Cloudinary.
  - Explore live ward issues on an interactive Leaflet GIS map (`/explore`), upvote community issues (`/api/complaints/[id]/upvote`), track submitted complaints (`/my-complaints`), and verify or dispute officer resolutions (`/api/complaints/[id]/verify`).
- **Field Officer Console (`/officer/dashboard`)**
  - Scoped strictly to the signed-in officer's assigned ward jurisdiction.
  - Filterable queue (**My Ward Problems**, **Assigned To Me**, **In Progress**, and **Resolved By Me**) synced with the interactive ward map.
  - On-site field resolution workflow requiring GPS distance and accuracy validation, photographic proof, and resolution remarks.
- **Admin Governance Console (`/admin`)**
  - Manage unmapped/triage complaints (`/api/admin/triage`), assign wards/agencies, arbitrate citizen-disputed resolutions (`/api/admin/complaints/[id]/arbitrate`), and provision/manage officer allowlist accounts with custom passwords (`/api/admin/officers`).
- **Ward Accountability & Leaderboard (`/leaderboard`)**
  - Compares ward performance using **Civic Trust Index (CTI)**, resolution rates, reopen rates, and SLA compliance metrics.
- **Bilingual Support & Role-Based Access**
  - English and Kannada UI localization (`lib/i18n.tsx`) and NextAuth-enforced `citizen`, `officer`, and `admin` roles (`lib/apiAuth.ts`).

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Framework & Language** | Next.js 14 (App Router), React 18, TypeScript |
| **Styling & UI** | Tailwind CSS, PostCSS, Lucide React icons |
| **Database & Validation** | MongoDB, Mongoose, Zod |
| **Authentication** | NextAuth.js (Google OAuth & Credentials when `DEMO_AUTH=true`), `bcryptjs` |
| **GIS & Geolocation** | Leaflet, React Leaflet, Haversine distance & GPS accuracy validation |
| **Media & Notifications** | Cloudinary (server-signed direct uploads), Nodemailer, in-app notifications |
| **Tooling & Testing** | ESLint, `tsx`, MongoDB Memory Server |

---

## SLA Targets by Category

| Category | SLA Window |
| --- | --- |
| Sanitation | 24 hours |
| Streetlights | 48 hours |
| Water Supply & Drainage | 48 hours |
| Roads | 72 hours |
| Others (Default) | 72 hours |

---

## Prerequisites

- **Node.js** 18+ (recommended LTS 20)
- **npm**
- **MongoDB** database (MongoDB Atlas or local `mongod`)
- **Cloudinary** account (for complaint and resolution image uploads)
- Optional: **Google OAuth** credentials for Google sign-in

---

## Environment Setup

Copy `.env.local.example` to `.env.local` and configure your values:

```bash
cp .env.local.example .env.local
```

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` | MongoDB connection string |
| `NEXTAUTH_URL` | Base URL of the app (e.g., `http://localhost:3000`) |
| `NEXTAUTH_SECRET` | Secret key used by NextAuth.js to sign sessions |
| `DEMO_AUTH` | Set to `true` to enable credentials login & seeded demo accounts |
| `CRON_SECRET` | Bearer token protecting `GET`/`POST /api/cron/auto-close` |
| `GOOGLE_CLIENT_ID` | Optional Google OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | Optional Google OAuth client secret |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name for signed uploads |
| `CLOUDINARY_API_KEY` | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret |
| `CLOUDINARY_UPLOAD_PRESET` | Cloudinary upload preset name |

---

## Getting Started

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Seed pilot Bengaluru wards, agencies, users, and complaints**

   > **Warning:** Running `npm run seed` resets and repopulates database collections with clean pilot data.

   ```bash
   npm run seed
   ```

3. **Run the development server**

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000) in your browser.

4. **Build for production**

   ```bash
   npm run build
   npm start
   ```

---

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Next.js development server |
| `npm run build` | Build optimized production bundle |
| `npm start` | Start built Next.js production server |
| `npm run lint` | Run Next.js ESLint checks |
| `npm run seed` | Seed Bengaluru pilot wards, agencies, users, and sample complaints (`scripts/seedPilot.ts`) |
| `npm run test:spatial` | Run spatial & ward containment verification (`scripts/testSpatial.ts`) |
| `npm run test:fixes` | Run API role, SLA, and workflow verification suite (`scripts/testFixes.ts`) |
| `npm run test:e2e` | Run end-to-end workflow test script (`scripts/testFullE2E.ts`) |

---

## Application Routes & API Overview

### Pages (`app/`)
- `/` — Civic landing portal & live pilot statistics
- `/explore` — Interactive public complaint map and filterable feed
- `/report` — Citizen-only geo-tagged complaint submission wizard
- `/my-complaints` — Citizen ticket tracker & resolution verification
- `/complaints/[id]` — Individual complaint timeline, evidence & verification page
- `/officer/dashboard` — Ward-scoped field officer queue, map & GPS resolution console
- `/admin` — Triage routing, dispute arbitration & officer account management
- `/leaderboard` — Ward Civic Trust Index (CTI) & SLA rankings
- `/login` — Role-aware authentication portal

### API Route Groups (`app/api/`)
- `/api/auth/[...nextauth]`, `/api/auth/register`, `/api/auth/demo-accounts` — Authentication & registration
- `/api/complaints`, `/api/complaints/my`, `/api/complaints/nearby`, `/api/complaints/[id]` — Complaint CRUD & spatial queries
- `/api/complaints/[id]/status`, `/api/complaints/[id]/resolve`, `/api/complaints/[id]/verify`, `/api/complaints/[id]/upvote` — Ticket lifecycle actions
- `/api/wards` — Ward GeoJSON boundaries & metadata
- `/api/admin/triage`, `/api/admin/disputes`, `/api/admin/metadata`, `/api/admin/officers`, `/api/admin/officers/[id]`, `/api/admin/complaints/[id]/*` — Admin governance endpoints
- `/api/notifications`, `/api/notifications/[id]/read`, `/api/notifications/read-all` — In-app notification feeds
- `/api/uploads/sign` — Cloudinary upload signature endpoint
- `/api/cron/auto-close` — Automated verification window closure worker

---

## Project Structure

```text
JAAGO/
├── app/                # Next.js App Router pages and API route handlers
├── components/         # Navbar, CivicLeafletMap, UI primitives, providers
├── lib/                # Auth, RBAC, DB connector, SLA logic, geo helpers, i18n, Zod schemas
├── models/             # Mongoose schemas (User, Complaint, Ward, Agency, Vote, Notification, OfficerAllowList)
├── scripts/            # Database seeding, spatial verification, and test scripts
├── seed/               # Seed assets (sample photo URLs)
└── docs/               # Project documentation
```
