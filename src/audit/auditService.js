// One way in to the audit log, so every call site records the same shape.
//
// Reads go in here as well as writes. In a documentation platform the
// interesting event is somebody opening a client's documentation, and a read
// trail that starts the month somebody asks for it is not a read trail.

import * as auditStore from '../stores/auditStore.js';
import { clientIp, userAgentOf } from '../auth/sessions.js';

export const Actions = {
  SIGNIN_STARTED: 'auth.signin.started',
  SIGNIN_OK: 'auth.signin.ok',
  SIGNIN_DENIED: 'auth.signin.denied',
  SIGNIN_ERROR: 'auth.signin.error',
  SIGNOUT: 'auth.signout',
  TOTP_CHALLENGED: 'auth.totp.challenged',
  TOTP_FAILED: 'auth.totp.failed',
  TOTP_ENROLLED: 'auth.totp.enrolled',
  SESSION_EXPIRED: 'auth.session.expired',
  USER_CREATED: 'user.created',
  USER_UPDATED: 'user.updated',
  USER_DELETED: 'user.deleted',
  AUDIT_READ: 'audit.read',
  USERS_READ: 'user.read',
  // Who is on which team, and where that answer came from.
  USER_TEAM_CHANGED: 'user.team.changed',
  // Which clients somebody may see, and every refused attempt at one
  // they may not. The refusals are the point: a person who cannot see a
  // client gets the same 404 as a client that does not exist, so the
  // only place the attempt is visible at all is here.
  USER_ACCESS_CHANGED: 'user.client.access.changed',
  // What a level lets an account do, recorded with both sides of the
  // change. The useful question a year from now is not what a level
  // holds, it is what it held in March, and a count never answers that.
  ACCESS_LEVEL_CHANGED: 'access.level.changed',
  CLIENT_ACCESS_DENIED: 'client.access.denied',
  AGENT_SYNC_PREVIEW: 'user.agent.sync.preview',
  AGENT_SYNC_APPLIED: 'user.agent.sync.applied',
  HALO_TEAM_MAPPED: 'user.halo.team.mapped',
  // Reads of client data are recorded as well as writes. In a documentation
  // platform the interesting event is somebody opening a client.
  CLIENTS_READ: 'client.list.read',
  CLIENT_READ: 'client.read',
  CLIENT_IMPORT_PREVIEW: 'client.import.preview',
  CLIENT_IMPORT_APPLIED: 'client.import.applied',
  CLIENT_FILTER_CHANGED: 'client.import.filter.changed',
  CLIENT_ARCHIVED: 'client.archived',
  CLIENT_UNARCHIVED: 'client.unarchived',
  CLIENT_DELETED: 'client.deleted',
  // Our own company row. Created once, so it is worth a line of its
  // own: "who are we" is not a question that should change quietly.
  SELF_CREATED: 'client.self.created',
  // Which Halo client is us. Typed by an administrator, never matched,
  // and it decides whose people and assets get pulled in under our own
  // name, so both directions are recorded.
  SELF_HALO_LINKED: 'client.self.halo.linked',
  SELF_HALO_UNLINKED: 'client.self.halo.unlinked',
  // And the same for an ordinary client. A client typed in here before
  // the PSA record existed, joined to it afterwards, is the moment its
  // name stops being ours and starts being Halo's.
  CLIENT_HALO_LINKED: 'client.halo.linked',
  CLIENT_HALO_UNLINKED: 'client.halo.unlinked',
  // What somebody typed about a site. Not the text, just that it
  // changed and how many sections there are now.
  SITE_NOTES_CHANGED: 'site.notes.changed',
  // A site nobody imported, and later corrections to it. Worth its own
  // line because a site is what client records hang off: one typed in
  // by mistake is a place things get filed and then lost.
  SITE_CREATED: 'site.created',
  SITE_CHANGED: 'site.changed',
  // What the catalogue brought, and when. A tenant being furnished is
  // a change to what everybody sees, so it is worth a line.
  CATALOGUE_READ: 'catalogue.read',
  CATALOGUE_APPLIED: 'catalogue.applied',
  CONNECTOR_SAVED: 'connector.saved',
  CONNECTOR_TESTED: 'connector.tested',
  CONNECTOR_READ: 'connector.read',
  SYNC_FAILED: 'sync.failed',
  SYNC_SCHEDULE_CHANGED: 'sync.schedule.changed',
  SYNC_RUNS_READ: 'sync.runs.read',
  ASSET_IMPORT_PREVIEW: 'asset.import.preview',
  ASSET_IMPORT_APPLIED: 'asset.import.applied',
  ASSET_TYPE_MAPPED: 'asset.type.mapped',
  ASSET_TYPE_CHANGED: 'asset.type.changed',
  ASSET_TYPE_EXCLUDED: 'asset.type.excluded',
  // Opening one asset is a read of client data, so it is recorded the
  // same way opening a client is.
  ASSET_READ: 'asset.read',
  // An asset written down here rather than imported. The first write
  // into assets that is not the Halo import, so it is worth a trail of
  // its own: an asset nobody can account for is how a documentation
  // platform starts being distrusted.
  ASSET_CREATED: 'asset.created',
  ASSET_FIELDS_SAVED: 'asset.fields.saved',
  ASSET_FIELD_CHANGED: 'asset.field.changed',
  // Where a field's value comes from. Reading the vendor's catalogue is a
  // read of the vendor, not of a client, and it is recorded separately
  // from the decision somebody then takes with it.
  ASSET_FIELD_CATALOGUE_READ: 'asset.field.catalogue.read',
  ASSET_FIELD_MAPPED: 'asset.field.mapped',
  ASSET_FIELD_UNMAPPED: 'asset.field.unmapped',
  ASSET_LINKED: 'asset.linked',
  ASSET_UNLINKED: 'asset.unlinked',
  // Where a certificate is installed. Its own actions rather than a
  // link, because the confirmation is the interesting event: somebody
  // saying they went and looked is a different claim from somebody
  // writing it down the first time, and an installation nobody has
  // confirmed for two years is what this trail is for.
  CERTIFICATE_INSTALLED: 'certificate.installed',
  CERTIFICATE_INSTALLATION_CHANGED: 'certificate.installation.changed',
  CERTIFICATE_INSTALLATION_CONFIRMED: 'certificate.installation.confirmed',
  CERTIFICATE_INSTALLATION_REMOVED: 'certificate.installation.removed',

  // Joining a client to a system that is not Halo, and reading what that
  // system says about them. The read of the vendor's own organisation
  // list is recorded apart from the decision somebody then takes with it,
  // for the same reason the asset field catalogue read is.
  CLIENT_SOURCE_LISTED: 'client.source.listed',
  CLIENT_LINKED: 'client.linked',
  CLIENT_UNLINKED: 'client.unlinked',
  FEATURE_SOURCE_MAPPED: 'feature.source.mapped',
  FEATURE_SOURCE_UNMAPPED: 'feature.source.unmapped',
  // Opening a client's security posture is a read of client data and is
  // logged as one. It is the question an attacker inside the building
  // would ask first.
  CLIENT_SECURITY_READ: 'client.security.read',
  // What a person said is true for one client, and the headings and
  // items that question was asked under. The first is about a client
  // and the second is about Lindentech's own shape, so they are two
  // actions rather than one.
  SECURITY_EVIDENCE_RECORDED: 'client.security.evidence',
  SECURITY_SHAPE_CHANGED: 'security.shape.changed',
  PROCESS_READ: 'process.read',
  PROCESS_TEMPLATE_CHANGED: 'process.template.changed',
  PROCESS_ADOPTED: 'process.adopted',
  PROCESS_STEP_DECIDED: 'process.step.decided',
  CHECKLIST_STARTED: 'checklist.started',
  CHECKLIST_TICKED: 'checklist.ticked',
  CHECKLIST_FINISHED: 'checklist.finished',
  ASSETS_READ: 'asset.list.read',
  DOMAINS_READ: 'domain.list.read',
  DOMAIN_CHANGED: 'domain.changed',
  STANDARDS_READ: 'standard.list.read',
  STANDARD_READ: 'standard.read',
  STANDARD_CHANGED: 'standard.changed',
  STANDARD_EXCEPTION_DECIDED: 'standard.exception.decided',
  ASSESSMENT_READ: 'assessment.read',
  ASSESSMENT_STARTED: 'assessment.started',
  ASSESSMENT_RATED: 'assessment.rated',
  ASSESSMENT_PUBLISHED: 'assessment.published',
  INITIATIVES_READ: 'initiative.list.read',
  INITIATIVE_RAISED: 'initiative.raised',
  INITIATIVE_CHANGED: 'initiative.changed',
  PLANS_READ: 'plan.list.read',
  PLAN_CHANGED: 'plan.changed',
  PLAN_FEATURE_CHANGED: 'plan.feature.changed',
  PLAN_IMPORT_PREVIEW: 'plan.import.preview',
  PLAN_IMPORT_APPLIED: 'plan.import.applied',
  PLAN_AGREEMENT_MAPPED: 'plan.agreement.mapped',
  PLAN_AGREEMENT_PREVIEW: 'plan.agreement.preview',
  PLAN_AGREEMENT_APPLIED: 'plan.agreement.applied',
  CLIENT_PLAN_CHANGED: 'client.plan.changed',
  CLIENT_INCLUSION_CHANGED: 'client.inclusion.changed',
  // The record of what we actually did for a client, as against what we
  // sold them. Reads are logged like every other read of client data.
  COMMITMENTS_READ: 'commitment.list.read',
  COMMITMENT_RECORDED: 'commitment.recorded',
  COMMITMENT_UNRECORDED: 'commitment.unrecorded',
  TEAM_CHANGED: 'team.changed',
  // A role is a job somebody holds, which is not a team.
  ROLE_CHANGED: 'role.changed',
  SYSTEM_CHANGED: 'system.changed',
  SYSTEM_LINKED: 'system.linked',
  RESPONSIBILITY_CHANGED: 'responsibility.changed',
  // The whole firm's RACI in one read. Logged because with clients in it
  // the register names every client, which is the read this product
  // promised to keep a trail of.
  REGISTER_READ: 'responsibility.register.read',
  CLIENT_OWNERSHIP_CHANGED: 'client.ownership.changed',
  ONBOARDING_READ: 'onboarding.read',
  ONBOARDING_TEMPLATE_CHANGED: 'onboarding.template.changed',
  ONBOARDING_STARTED: 'onboarding.started',
  ONBOARDING_STEP_SETTLED: 'onboarding.step.settled',
  ONBOARDING_COMPLETED: 'onboarding.completed',
  // Documentation is the part people read rather than change, so the read
  // is the interesting event and it is recorded with the document named.
  DOCUMENTS_READ: 'document.list.read',
  DOCUMENT_READ: 'document.read',
  DOCUMENT_CHANGED: 'document.changed',
  DOCUMENT_HISTORY_READ: 'document.history.read',
  // A file leaving the platform, which is a bigger event than a page
  // being looked at: after this the client's diagram is on somebody's
  // laptop and nothing here governs it any more. Its own action, so
  // "what has been taken out of this client's documentation" is a
  // question the log can answer on its own.
  DOCUMENT_ATTACHMENT_DOWNLOADED: 'document.attachment.downloaded',
  // How often documentation is read again, tenant wide. Changing it
  // moves the review date of every document that has not overridden
  // it, so it is worth a line of its own.
  DOCUMENT_REVIEW_PERIOD_CHANGED: 'document.review.period.changed',
  // Who is allowed to say a document is still right. A permission change,
  // so it is its own line rather than a footnote on the period.
  DOCUMENT_REVIEWERS_CHANGED: 'document.reviewers.changed',
  // The act itself. The review log is the record people read; this is the
  // trail, and it records a refused attempt as well as a done one.
  DOCUMENT_REVIEWED: 'document.reviewed',
  DOCUMENT_REVIEWS_READ: 'document.reviews.read',
  NETWORKS_READ: 'network.list.read',
  NETWORK_CHANGED: 'network.changed',
  SEARCH_RUN: 'search.run',
  // Where the how-to lives, for anything that has one.
  LINK_CHANGED: 'link.changed',
  // A client's own people. Not accounts: nothing in here can sign in.
  CONTACTS_READ: 'contact.list.read',
  CONTACT_CHANGED: 'contact.changed',
  CONTACT_IMPORT_PREVIEW: 'contact.import.preview',
  CONTACT_IMPORT_APPLIED: 'contact.import.applied',
};

// detail is for what happened, never for what came back. A vendor response,
// a token, a secret or a password never reaches this function.
const FORBIDDEN_DETAIL_KEYS = [
  'password', 'secret', 'token', 'id_token', 'access_token', 'refresh_token',
  'code', 'code_verifier', 'client_assertion', 'totp', 'totpSecret',
];

export function safeDetail(detail) {
  if (!detail || typeof detail !== 'object') return {};
  const out = {};
  for (const [key, value] of Object.entries(detail)) {
    if (FORBIDDEN_DETAIL_KEYS.some((f) => key.toLowerCase().includes(f.toLowerCase()))) {
      out[key] = '[redacted]';
      continue;
    }
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) {
      // A short list of plain values is the answer to "what was applied",
      // so it is kept. Recording "2" where [482, 722] belongs makes the
      // trail useless for exactly the question it exists to answer.
      // Anything longer, or holding objects, is a vendor payload and only
      // its size is recorded.
      const primitives = value.every((v) => v === null || typeof v !== 'object');
      out[key] = primitives && value.length <= 50
        ? value.map((v) => (typeof v === 'string' ? v.slice(0, 120) : v))
        : value.length;
      continue;
    }
    if (typeof value === 'object') {
      out[key] = safeDetail(value);
      continue;
    }
    out[key] = typeof value === 'string' ? value.slice(0, 500) : value;
  }
  return out;
}

// Writing the log must not be the thing that takes a request down, but a
// failure to write it must not pass unseen either.
export async function record(entry) {
  try {
    return await auditStore.record({ ...entry, detail: safeDetail(entry.detail) });
  } catch (err) {
    console.error(`[audit] FAILED to record ${entry.action}: ${err.message}`);
    return null;
  }
}

// The form every route uses: context from the request, the rest from the
// call site.
export function auditor(req) {
  return (entry) => record({
    tenantId: entry.tenantId ?? req.session?.tenantId ?? req.tenantId ?? null,
    actorUserId: entry.actorUserId ?? req.user?.id ?? null,
    actorLabel: entry.actorLabel ?? req.user?.email ?? null,
    ip: clientIp(req),
    userAgent: userAgentOf(req),
    requestId: req.id ?? null,
    ...entry,
  });
}

export function attachAuditor(req, _res, next) {
  req.audit = auditor(req);
  next();
}
