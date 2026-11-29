# Austral CRM

The client application is independent of the technical dashboard. Both use the same authenticated backend and tenant memberships, avoiding duplicated customer databases and credentials.

## Routes

- `https://crm.australwebstudio.com/`: client CRM (host-based entry).
- `/crm`: identical application on the existing deployment; useful while DNS is being configured.
- `/crm/app.js`, `/crm/connections.js`, `/crm/style.css`: standalone client assets.
- `/api/crm/session`, `/api/crm/workspace`: authenticated, curated views of the current business.
- CRM POST actions: `contacts`, `notes`, `deals`, `tasks`, `conversation`, `profile`, `reply`.

Production technical endpoints require an active Austral platform administrator, except the isolated Meta review demo. CRM operations, authorized channel onboarding and the existing calendar endpoints remain available according to tenant roles. Business identifiers are resolved through verified memberships, never from a submitted CRM record. The technical dashboard redirects unauthorized clients to `/crm`.

## Persistence

CRM contacts, notes, opportunities, tasks and activity are stored under `assistant_workspace.payload.crm`, using the existing per-business compare-and-swap transaction. No additional schema migration or broad table grants are required. Existing conversation data and configuration are retained. Contact, opportunity and task collections are bounded at 3,000 records each; per-contact notes retain the last 100 entries.

Only verified live conversations and imported real history appear in the CRM. New simulator records are explicitly marked and excluded. CRM responses omit raw channel authorization, integration tokens, prompts, technical rules and internal audit data. CSV export is generated in the user's browser with spreadsheet formula protection.

## Messages

- Human takeover, release and resolution affect only the selected conversation.
- Replies require human takeover, an open conversation, an owner/admin role and a verified channel source.
- Instagram uses the existing tenant-bound, idempotent sender and Meta response windows.
- WhatsApp manual replies use tenant-encrypted credentials, a confirmed coexistence/receiving connection, the original signed Meta timestamp, a verified phone ID and recipient, and a durable receipt claimed before any external send. The 24-hour window is enforced on the server; uncertain sends are not automatically retried.
- Meta acceptance is not represented as delivery.
- Automatic WhatsApp answering is not enabled by this CRM. A separate implementation and real-number validation remain necessary.
- Agent roles can manage CRM records and conversation ownership but cannot send external replies or update the business profile in this release.

## Connections and agenda

Onboarding runs through the existing official configuration at `asistente.australwebstudio.com/crm`, where the existing allowed Meta/Google callback origins and host cookies apply. From the CRM subdomain, the client is directed to that secure step and authenticates with the same business account. Fixed callback routing returns to the CRM. No passwords or tokens are copied between origins.

Calendar bookings use the existing Google availability checks, explicit manual confirmation and deterministic request ID. Unconnected or unverified services display their actual state and do not pretend to be active. Calendar entries are those created through this platform, not an import of every external event.

## DNS

The custom domain is assigned to the existing Vercel project. Authoritative nameservers are DonWeb (`ns1.donweb.com`, `ns2.donweb.com`). Vercel reported the following recommended record on 2026-11-29:

- Type: CNAME
- Name: crm
- Target: bd0c99e5dd6934ba.vercel-dns-017.com

Verify the returned configuration before changing DNS. Preserve unrelated records. Domain ownership verification alone does not mean DNS or HTTPS is ready.

## Validation

Automated tests cover isolation and foreign identifiers, authorization, curated output, persistent CRM workflows, contact notes, status transitions, real-only inbox selection, signed WhatsApp timestamps, manual reply windows and durable duplicate prevention. Real Meta/Google authorization and customer-number delivery still require the account owner and a live connected number; no credentials or fake customers are seeded by this release.

## Operational additions and tenant identity (2026-11-29)

Valentino identity is resolved server-side from its verified business UUID or canonical slug. Only that business receives its official logo and red/black palette. Default login, Austral and all other businesses retain Austral branding. Switching business or logging out resets branding, clears search results and closes documents. Cosmetic branding never changes tenant permissions.

The home view summarizes actual open conversations, pending follow-ups, active opportunity values grouped by currency, quote statuses and workspace activity. There are no fabricated sales or performance metrics. Global search covers only the currently returned tenant contacts, tasks, opportunities and quotes. Conversations can be pinned or marked high priority without changing assistant state.

`quotes` and `templates` are additional CRM POST actions and workspace collections, protected by existing tenant authentication and compare-and-swap writes. Quotes validate contact ownership, statuses, dates, integer quantities and line prices. Totals are recomputed server-side using cents; client totals are ignored. They are internal commercial proposals with manually recorded status, not invoices, payment receipts, automatic messages or bookings. Print preview uses the browser print/PDF dialog. Saved replies are manually inserted into a human reply composer and do not change approved service content or assistant automation.

Bounds: 1,000 quotes, up to 20 lines each; 100 saved replies, text up to 4,000 characters. No new schema or broad permissions. No production customer data seeded.
