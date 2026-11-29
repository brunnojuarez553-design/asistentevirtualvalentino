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
