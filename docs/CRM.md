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

## Alerts, vehicles, follow-ups, reminders and reporting

Operations are isolated in `lib/crm-operations.mjs` and reuse current-business CAS persistence. Vehicles support linked contacts, plate, engine, year, mileage and the last 100 manually registered service records. Existing contact vehicle text is retained rather than silently converted to a verified vehicle. Quote follow-up stores outcomes, the next contact and the last 50 contact notes; accepted/rejected states close follow-up alerts.

Unanswered alerts are derived from the latest inbound message and actual outbound acceptance/import evidence; drafts do not dismiss them. Owner/admin can set a 15-minute to 24-hour threshold. Desktop notifications require the user's browser permission and an open authenticated CRM tab; no push delivery is promised when the tab is closed.

Reminders are either internal team actions or explicit, owner/admin-authorized WhatsApp template sends. Scheduling requires current-business contact ownership, an international phone, per-record consent provenance, no contact opt-out, current approved positional simple-text Meta template and a confirmed live calendar booking for appointment reminders. Supported template bodies have up to 10 sequential positional text parameters, static text header/footer and no interactive/media components. Stored record IDs and creation request IDs prevent duplicate scheduling and external receipt claims prevent duplicate sending. Meta acceptance is reported separately from delivery.

Daily production cron: `/api/cron/crm-reminders`, `0 12 * * *` (12:00 UTC), protected by the production-only `CRON_SECRET`. It is a daily batch, not precise per-minute scheduling. Current run limit: first 100 businesses, up to 20 due WhatsApp reminders per business. Results expose a `limited` flag for capacity expansion; provider calls are time bounded. Reminders older than 48 hours expire; closed quotes are cancelled; changed contact/opt-out, departed authorizing staff, disconnected integrations and cancelled/past appointments block sending. Ambiguous results become `check_required` with no automatic retry, and interrupted `processing` records appear in review alerts. No existing account is opted in and no real messages are seeded.

Reports read actual verified conversation activity and exclude simulator records. First response uses accepted/imported outgoing evidence, per-channel opportunity win/loss uses current recorded close state and last-update date, and accepted quote amounts are grouped by currency, never presented as payments or invoiced revenue. Attribution follows a contact's uniquely linked channel; multichannel and manual contacts remain unattributed. Trends and aggregates support 7/30/90/365-day windows; CSV exports contain aggregate data.

New curated routes: GET `reports?days=30`, GET `reminder-templates`; POST `vehicles`, `vehicle-service`, `quote-followup`, `reminders`, `reminder-state`, `operations-settings`. Meta/Google provider credentials and raw technical configuration remain excluded from client payloads.
