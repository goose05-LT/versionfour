// Thin routes. The matrix is built in domain/planMatrix.js.

import express from 'express';

import * as planStore from '../stores/planStore.js';
import * as commitmentStore from '../stores/commitmentStore.js';
import * as planService from './planService.js';
import * as commitmentService from './commitmentService.js';
import { addSection, removeSection, setSection } from '../domain/planContent.js';
import { CADENCES, isCadence } from '../domain/cadences.js';
import { requireAuth, can } from '../auth/guards.js';
import { accessOf, refuse } from '../auth/entitlement.js';
import { visibleRows } from '../domain/entitlement.js';
import { Actions } from '../audit/auditService.js';
import { getPsaConnector } from '../connectors/index.js';

const router = express.Router();

router.use(requireAuth);

function handle(err, res, next) {
  if (err.name === 'ConflictError') return res.status(409).json({ error: err.message });
  if (err.name === 'NotFoundError') return res.status(404).json({ error: 'not found' });
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
  return next(err);
}

function bad(res, message) {
  return res.status(400).json({ error: message });
}

const INCLUSION = new Set(['yes', 'no', 'optional', 'addon', 'payg', 'quoted', 'project']);
const SCOPES = new Set(['current', 'archived', 'all']);
const GRADES = new Set(['measured', 'evidenced', 'asserted']);

// A field a person left blank is not a field they filled in with nothing.
function blankOf(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

router.get('/', can('plans:view'), async (req, res, next) => {
  try {
    const scope = SCOPES.has(req.query.scope) ? req.query.scope : 'all';
    const plans = await planStore.listPlans(req.user.tenantId, { scope });
    await req.audit({ action: Actions.PLANS_READ, outcome: 'ok', detail: { count: plans.length, scope } });
    return res.json({ plans });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/matrix', can('plans:view'), async (req, res, next) => {
  try {
    const scope = SCOPES.has(req.query.scope) ? req.query.scope : 'current';
    const sort = req.query.sort === 'entered' ? 'entered' : 'staircase';
    const matrix = await planService.matrix(req.user.tenantId, {
      scope, sort, groupId: req.query.groupId || null,
    });
    await req.audit({
      action: Actions.PLANS_READ, outcome: 'ok',
      detail: {
        scope, features: matrix.featureCount, plans: matrix.plans.length,
        undecided: matrix.undecided, hidden: matrix.hiddenCount,
      },
    });
    // The periods go with the matrix rather than being typed again in the
    // screen, so there is one list and it cannot drift.
    return res.json({ ...matrix, cadences: CADENCES });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- importing a matrix from a csv ------------------------------------------

router.post('/import/preview', can('plans:add'), async (req, res, next) => {
  try {
    const { csv } = req.body ?? {};
    if (typeof csv !== 'string' || !csv.trim()) return bad(res, 'send the file contents as csv');
    const preview = await planService.importPreview(req.user.tenantId, csv, {
      xMeans: req.body.xMeans ?? null,
    });
    await req.audit({
      action: Actions.PLAN_IMPORT_PREVIEW, outcome: preview.ok ? 'ok' : 'denied',
      detail: preview.ok
        ? {
          inclusions: preview.counts.inclusions,
          newInclusions: preview.counts.newInclusions,
          newPlans: preview.counts.newPlans,
          unrecognised: preview.unrecognised.length,
          ambiguous: preview.ambiguous,
        }
        : { error: preview.error },
    });
    return res.json(preview);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/import/apply', can('plans:add'), async (req, res, next) => {
  try {
    const { csv } = req.body ?? {};
    if (typeof csv !== 'string' || !csv.trim()) return bad(res, 'send the file contents as csv');
    const result = await planService.importApply(req.user.tenantId, csv, {
      xMeans: req.body.xMeans ?? null,
    });
    await req.audit({
      action: Actions.PLAN_IMPORT_APPLIED, outcome: 'ok',
      detail: result,
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- Halo agreements --------------------------------------------------------

router.get('/agreements', can('plans:setup'), async (req, res, next) => {
  try {
    const result = await planService.agreementOptions(req.user.tenantId);
    await req.audit({
      action: Actions.PLANS_READ, outcome: 'ok',
      detail: { contracts: result.contracts, pairs: result.options.length },
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/agreements', can('plans:edit'), async (req, res, next) => {
  try {
    const { planId, typeKey, typeName, subtypeKey, subtypeName, label, autoApply } = req.body ?? {};
    if (!planId) return bad(res, 'planId is required');
    if (typeKey == null && subtypeKey == null) {
      return bad(res, 'a mapping needs a contract type or an agreement subtype');
    }
    // The provider is the one that is connected, not one the browser named.
    // A mapping that could claim to have come from a system this tenant does
    // not have is a mapping that reads as evidence and is not.
    const { provider } = await getPsaConnector(req.user.tenantId);
    const mapping = await planStore.setAgreementMapping(req.user.tenantId, {
      planId, provider, typeKey, typeName, subtypeKey, subtypeName, label, autoApply,
      createdBy: req.user.id,
    });
    await req.audit({
      action: Actions.PLAN_AGREEMENT_MAPPED, outcome: 'ok',
      objectType: 'plan', objectId: planId,
      detail: {
        provider,
        typeKey: typeKey ?? null,
        subtypeKey: subtypeKey ?? null,
        autoApply: mapping.autoApply,
      },
    });
    return res.json({ mapping });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/agreements/:id', can('plans:delete'), async (req, res, next) => {
  try {
    await planStore.removeAgreementMapping(req.user.tenantId, req.params.id);
    await req.audit({
      action: Actions.PLAN_AGREEMENT_MAPPED, outcome: 'ok',
      detail: { change: 'mapping removed' },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// Preview by default. Nothing is written unless apply is asked for, the same
// rule as every other import in this product.
router.post('/agreements/apply', can('plans:add'), async (req, res, next) => {
  try {
    const apply = req.body?.apply === true;
    const result = await planService.applyFromAgreements(req.user.tenantId, { apply });
    await req.audit({
      action: apply ? Actions.PLAN_AGREEMENT_APPLIED : Actions.PLAN_AGREEMENT_PREVIEW,
      outcome: 'ok',
      detail: { mapped: result.mapped, added: result.added, unmapped: result.unmapped.length },
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- bulk apply a plan to clients -------------------------------------------

router.post('/:id/clients', can('plans:add'), async (req, res, next) => {
  try {
    const clientIds = Array.isArray(req.body?.clientIds) ? req.body.clientIds : null;
    if (!clientIds || !clientIds.length) return bad(res, 'clientIds is required');
    // Every client named, checked one at a time. A bulk action is still
    // one action per client, and a list is an easy place to slip one in.
    for (const id of clientIds) {
      if (await refuse(req, res, id, { objectType: 'client' })) return undefined;
    }
    const result = await planStore.bulkAddClientPlans(
      req.user.tenantId, req.params.id, clientIds, { note: req.body.note ?? null },
    );
    await req.audit({
      action: Actions.CLIENT_PLAN_CHANGED, outcome: 'ok',
      objectType: 'plan', objectId: req.params.id,
      detail: { change: 'bulk applied', added: result.added, alreadyOn: result.alreadyOn },
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- plan groups: current plans, legacy plans ------------------------------

router.get('/plan-groups', can('plans:view'), async (req, res, next) => {
  try {
    return res.json({ planGroups: await planStore.listPlanGroups(req.user.tenantId) });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/plan-groups', can('plans:add'), async (req, res, next) => {
  try {
    if (!req.body?.name) return bad(res, 'name is required');
    const key = String(req.body.key ?? req.body.name).toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const planGroup = await planStore.createPlanGroup(req.user.tenantId, { ...req.body, key });
    await req.audit({
      action: Actions.PLAN_CHANGED, outcome: 'ok',
      objectType: 'plan_group', objectId: planGroup.id,
      detail: { change: 'plan group created', name: planGroup.name },
    });
    return res.status(201).json({ planGroup });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/plan-groups/:id', can('plans:edit'), async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    const planGroup = await planStore.updatePlanGroup(
      req.user.tenantId, req.params.id, req.body, version,
    );
    await req.audit({
      action: Actions.PLAN_CHANGED, outcome: 'ok',
      objectType: 'plan_group', objectId: planGroup.id, detail: { change: 'plan group updated' },
    });
    return res.json({ planGroup });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/plan-groups/:id', can('plans:delete'), async (req, res, next) => {
  try {
    const result = await planStore.deletePlanGroup(req.user.tenantId, req.params.id);
    await req.audit({
      action: Actions.PLAN_CHANGED, outcome: 'ok',
      objectType: 'plan_group', objectId: req.params.id,
      detail: { change: 'plan group deleted', ungrouped: result.ungrouped },
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/groups', can('plans:view'), async (req, res, next) => {
  try {
    return res.json({ groups: await planStore.listGroups(req.user.tenantId) });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/groups', can('plans:add'), async (req, res, next) => {
  try {
    if (!req.body?.name) return bad(res, 'name is required');
    const group = await planStore.createGroup(req.user.tenantId, req.body);
    await req.audit({
      action: Actions.PLAN_FEATURE_CHANGED, outcome: 'ok',
      objectType: 'plan_feature_group', objectId: group.id, detail: { change: 'band created' },
    });
    return res.status(201).json({ group });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/groups/:id', can('plans:edit'), async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    const group = await planStore.updateGroup(req.user.tenantId, req.params.id, req.body, version);
    await req.audit({
      action: Actions.PLAN_FEATURE_CHANGED, outcome: 'ok',
      objectType: 'plan_feature_group', objectId: group.id, detail: { change: 'band updated' },
    });
    return res.json({ group });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/groups/:id', can('plans:delete'), async (req, res, next) => {
  try {
    const result = await planStore.deleteGroup(req.user.tenantId, req.params.id);
    await req.audit({
      action: Actions.PLAN_FEATURE_CHANGED, outcome: 'ok',
      objectType: 'plan_feature_group', objectId: req.params.id,
      detail: { change: 'band deleted', ungrouped: result.ungrouped },
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/features', can('plans:view'), async (req, res, next) => {
  try {
    return res.json({ features: await planStore.listFeatures(req.user.tenantId) });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.put('/features/:id/plan-groups', can('plans:edit'), async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body?.planGroupIds) ? req.body.planGroupIds : null;
    if (!ids) return bad(res, 'planGroupIds is required, and may be empty');
    const result = await planStore.setFeatureScopes(req.user.tenantId, req.params.id, ids);
    await req.audit({
      action: Actions.PLAN_FEATURE_CHANGED, outcome: 'ok',
      objectType: 'plan_feature', objectId: req.params.id,
      detail: { change: 'plan groups set', groups: ids.length },
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/features', can('plans:add'), async (req, res, next) => {
  try {
    const { key, name } = req.body ?? {};
    if (!key || !name) return bad(res, 'key and name are required');
    const feature = await planStore.createFeature(req.user.tenantId, req.body);
    if (Array.isArray(req.body.planGroupIds) && req.body.planGroupIds.length) {
      await planStore.setFeatureScopes(req.user.tenantId, feature.id, req.body.planGroupIds);
    }
    await req.audit({
      action: Actions.PLAN_FEATURE_CHANGED, outcome: 'ok',
      objectType: 'plan_feature', objectId: feature.id,
      detail: { change: 'created', key, linkedToStandard: Boolean(feature.standardId) },
    });
    return res.status(201).json({ feature });
  } catch (err) {
    return handle(err, res, next);
  }
});

// One inclusion, in full. This is the pop-out behind a row name.
router.get('/features/:id', can('plans:view'), async (req, res, next) => {
  try {
    const found = await planService.inclusionDetail(req.user.tenantId, req.params.id);
    if (!found) return res.status(404).json({ error: 'not found' });
    // Which clients do it differently names clients. The inclusion is
    // everybody's; the list of clients beside it is not.
    const result = { ...found, overriding: visibleRows(accessOf(req), found.overriding) };
    await req.audit({
      action: Actions.PLANS_READ, outcome: 'ok',
      objectType: 'plan_feature', objectId: req.params.id,
      detail: { explained: result.described.explained, links: result.links.length },
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- what an inclusion means ------------------------------------------------
//
// Each of these reads the body, changes one section through the pure module,
// and writes the whole thing back under the row's version. Two people editing
// different sections of the same inclusion is the normal case, so the second
// one gets a conflict rather than silently losing the first one's work.

async function withBody(req, res, fn) {
  const { version } = req.body ?? {};
  if (!Number.isInteger(version)) return bad(res, 'version is required');
  const feature = await planStore.findFeature(req.user.tenantId, req.params.id);
  if (!feature) return res.status(404).json({ error: 'not found' });
  const next = fn(feature.body);
  const updated = await planService.saveInclusionBody(
    req.user.tenantId, req.params.id, next, version,
  );
  return res.json({ feature: updated });
}

router.put('/features/:id/sections/:key', can('plans:edit'), async (req, res, next) => {
  try {
    return await withBody(req, res, (body) => setSection(body, req.params.key, {
      title: req.body.title,
      intro: req.body.intro,
      text: req.body.text,
      points: req.body.points,
    }));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/features/:id/sections', can('plans:add'), async (req, res, next) => {
  try {
    return await withBody(req, res, (body) => addSection(body, req.body.title));
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/features/:id/sections/:key', can('plans:delete'), async (req, res, next) => {
  try {
    const feature = await planStore.findFeature(req.user.tenantId, req.params.id);
    if (!feature) return res.status(404).json({ error: 'not found' });
    const version = Number(req.query.version);
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    const updated = await planService.saveInclusionBody(
      req.user.tenantId, req.params.id, removeSection(feature.body, req.params.key), version,
    );
    return res.json({ feature: updated });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/features/:id', can('plans:edit'), async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    const feature = await planStore.updateFeature(req.user.tenantId, req.params.id, req.body, version);
    await req.audit({
      action: Actions.PLAN_FEATURE_CHANGED, outcome: 'ok',
      objectType: 'plan_feature', objectId: feature.id, detail: { change: 'updated' },
    });
    return res.json({ feature });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/features/:id', can('plans:delete'), async (req, res, next) => {
  try {
    await planStore.deleteFeature(req.user.tenantId, req.params.id);
    await req.audit({
      action: Actions.PLAN_FEATURE_CHANGED, outcome: 'ok',
      objectType: 'plan_feature', objectId: req.params.id, detail: { change: 'deleted' },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/features/:id/links', can('plans:add'), async (req, res, next) => {
  try {
    const { kind, label } = req.body ?? {};
    if (!kind || !label) return bad(res, 'kind and label are required');
    if (kind === 'process' && !req.body.processTemplateId) {
      return bad(res, 'a process link needs a process');
    }
    if (kind === 'standard' && !req.body.standardId) {
      return bad(res, 'a standard link needs a standard');
    }
    if (['kb', 'document', 'url'].includes(kind) && !req.body.url) {
      return bad(res, 'a link needs a url');
    }
    const link = await planStore.addFeatureLink(req.user.tenantId, req.params.id, req.body);
    await req.audit({
      action: Actions.PLAN_FEATURE_CHANGED, outcome: 'ok',
      objectType: 'plan_feature', objectId: req.params.id,
      detail: { change: 'link added', kind },
    });
    return res.status(201).json({ link });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/feature-links/:id', can('plans:delete'), async (req, res, next) => {
  try {
    await planStore.removeFeatureLink(req.user.tenantId, req.params.id);
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// One cell of the grid. Sending no inclusion clears it back to undecided,
// which is deliberately not the same as a cross.
router.put('/:planId/features/:featureId', can('plans:edit'), async (req, res, next) => {
  try {
    const { included, cadence, graceDays } = req.body ?? {};
    if (included && !INCLUSION.has(included)) {
      return bad(res, 'included must be yes, no, optional, addon, payg, quoted or project');
    }
    if (cadence && !isCadence(cadence)) {
      return bad(res, `${cadence} is not a period this knows about.`);
    }
    // Blank means the cadence's own default. Zero is a real answer, so it
    // is checked as a number rather than for truthiness.
    if (graceDays !== null && graceDays !== undefined && graceDays !== '') {
      const days = Number(graceDays);
      if (!Number.isInteger(days) || days < 0 || days > 365) {
        return bad(res, 'the grace is a whole number of days, from 0 to 365');
      }
    }
    if (graceDays && !cadence) {
      return bad(res, 'a grace only means something where there is a period to be late against');
    }
    const value = await planStore.setValue(
      req.user.tenantId, req.params.planId, req.params.featureId, req.body ?? {},
    );
    await req.audit({
      action: Actions.PLAN_CHANGED, outcome: 'ok',
      objectType: 'plan', objectId: req.params.planId,
      detail: { featureId: req.params.featureId, included: included ?? 'undecided' },
    });
    return res.json({ value });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/', can('plans:add'), async (req, res, next) => {
  try {
    const { key, name } = req.body ?? {};
    if (!key || !name) return bad(res, 'key and name are required');
    const plan = await planStore.createPlan(req.user.tenantId, req.body);
    await req.audit({
      action: Actions.PLAN_CHANGED, outcome: 'ok',
      objectType: 'plan', objectId: plan.id, detail: { change: 'created', key },
    });
    return res.status(201).json({ plan });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.get('/:id', can('plans:view'), async (req, res, next) => {
  try {
    const found = await planService.planDetail(req.user.tenantId, req.params.id);
    if (!found) return res.status(404).json({ error: 'not found' });
    // Who is on this plan is a list of clients, narrowed like any other.
    const result = { ...found, clients: visibleRows(accessOf(req), found.clients, (c) => c.id) };
    await req.audit({
      action: Actions.PLANS_READ, outcome: 'ok',
      objectType: 'plan', objectId: req.params.id,
      detail: { clients: result.clients.length },
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.patch('/:id', can('plans:edit'), async (req, res, next) => {
  try {
    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) return bad(res, 'version is required');
    const plan = await planStore.updatePlan(req.user.tenantId, req.params.id, req.body, version);
    await req.audit({
      action: Actions.PLAN_CHANGED, outcome: 'ok',
      objectType: 'plan', objectId: plan.id, detail: { change: 'updated' },
    });
    return res.json({ plan });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/:id', can('plans:delete'), async (req, res, next) => {
  try {
    await planStore.deletePlan(req.user.tenantId, req.params.id);
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- what a client is on ----------------------------------------------------

router.get('/clients/:clientId/plan', can('clientplans:view'), async (req, res, next) => {
  try {
    if (await refuse(req, res, req.params.clientId, { objectType: 'client' })) return undefined;
    const result = await planService.forClient(req.user.tenantId, req.params.clientId);
    await req.audit({
      action: Actions.PLANS_READ, outcome: 'ok',
      objectType: 'client', objectId: req.params.clientId,
      detail: { onPlan: result.onPlan, included: result.counts.included },
    });
    return res.json(result);
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/clients/:clientId/plan', can('clientplans:add'), async (req, res, next) => {
  try {
    if (!req.body?.planId) return bad(res, 'planId is required');
    if (await refuse(req, res, req.params.clientId, { objectType: 'client' })) return undefined;
    const clientPlan = await planStore.addClientPlan(req.user.tenantId, {
      ...req.body, clientId: req.params.clientId,
    });
    await req.audit({
      action: Actions.CLIENT_PLAN_CHANGED, outcome: 'ok',
      objectType: 'client', objectId: req.params.clientId,
      detail: { planId: req.body.planId, change: 'added' },
    });
    return res.status(201).json({ clientPlan });
  } catch (err) {
    return handle(err, res, next);
  }
});

// What a client gets on top of their plan. Never accepted without a reason:
// an add-on nobody can explain later is a billing argument waiting to happen,
// and an inclusion somebody quietly removed is worse.
router.put('/clients/:clientId/inclusions/:featureId', can('clientplans:edit'), async (req, res, next) => {
  try {
    const { included, reason } = req.body ?? {};
    if (!INCLUSION.has(included)) {
      return bad(res, 'included must be yes, no, optional, addon, payg, quoted or project');
    }
    if (!reason || !String(reason).trim()) {
      return bad(res, 'an override needs a reason');
    }
    if (await refuse(req, res, req.params.clientId, { objectType: 'client' })) return undefined;

    const override = await planStore.setClientInclusion(req.user.tenantId, {
      clientId: req.params.clientId,
      featureId: req.params.featureId,
      included,
      reason: String(reason).trim(),
      note: req.body.note ?? null,
      decidedBy: req.user.id,
    });

    await req.audit({
      action: Actions.CLIENT_INCLUSION_CHANGED, outcome: 'ok',
      objectType: 'client', objectId: req.params.clientId,
      detail: { featureId: req.params.featureId, included },
    });
    return res.json({ override });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/clients/:clientId/inclusions/:featureId', can('clientplans:delete'), async (req, res, next) => {
  try {
    if (await refuse(req, res, req.params.clientId, { objectType: 'client' })) return undefined;
    await planStore.clearClientInclusion(
      req.user.tenantId, req.params.clientId, req.params.featureId,
    );
    await req.audit({
      action: Actions.CLIENT_INCLUSION_CHANGED, outcome: 'ok',
      objectType: 'client', objectId: req.params.clientId,
      detail: { featureId: req.params.featureId, change: 'back to the plan' },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

// --- the datasheet: are we actually doing it --------------------------------
//
// The matrix says what we sold them. This says whether it happened. The
// two are never merged into one tick, because they are different facts.

router.get('/clients/:clientId/commitments', can('clientplans:view'), async (req, res, next) => {
  try {
    if (await refuse(req, res, req.params.clientId, { objectType: 'client' })) return undefined;
    const sheet = await commitmentService.forClient(req.user.tenantId, req.params.clientId);
    await req.audit({
      action: Actions.COMMITMENTS_READ, outcome: 'ok',
      objectType: 'client', objectId: req.params.clientId,
      detail: {
        rows: sheet.rows.length, overdue: sheet.states.overdue,
        nothingRecorded: sheet.grades.nothingRecorded,
      },
    });
    return res.json(sheet);
  } catch (err) {
    return handle(err, res, next);
  }
});

// Record that a commitment was met. The period comes from the server, not
// the form: a review held three days late still belongs to the period it
// was owed in, and letting a browser choose would hide every slip.
router.post('/clients/:clientId/commitments/:featureId', can('clientplans:add'), async (req, res, next) => {
  try {
    if (await refuse(req, res, req.params.clientId, { objectType: 'client' })) return undefined;

    const { cadence, grade } = req.body ?? {};
    if (!isCadence(cadence)) return bad(res, 'a period is needed to know what was met');
    if (!GRADES.has(grade)) return bad(res, 'grade must be measured, evidenced or asserted');

    const period = commitmentService.currentPeriod(cadence);
    if (!period) return bad(res, 'that period cannot be worked out');

    // The grade stored is what it actually was. Evidenced means an
    // artefact exists, and if none was given it is an assertion whatever
    // the form said. The database enforces this too; saying it here means
    // the person gets a sentence rather than a constraint violation.
    const hasArtefact = Boolean(
      blankOf(req.body.ticketRef) || req.body.documentId || blankOf(req.body.linkUrl),
    );
    if (grade === 'evidenced' && !hasArtefact) {
      return bad(res, 'Evidenced needs a ticket, a document or a link. Without one it is asserted.');
    }
    if (grade === 'measured' && !blankOf(req.body.value)) {
      return bad(res, 'Measured needs the value that was read.');
    }

    const event = await commitmentStore.record(req.user.tenantId, {
      clientId: req.params.clientId,
      featureId: req.params.featureId,
      periodStart: period.start,
      periodEnd: period.end,
      grade,
      value: req.body.value,
      unit: req.body.unit,
      ticketRef: req.body.ticketRef,
      documentId: req.body.documentId ?? null,
      linkUrl: req.body.linkUrl,
      note: req.body.note,
      source: 'hand',
    }, { confirmedBy: req.user.id });

    await req.audit({
      action: Actions.COMMITMENT_RECORDED, outcome: 'ok',
      objectType: 'client', objectId: req.params.clientId,
      detail: { featureId: req.params.featureId, grade, period: period.start },
    });
    return res.status(201).json({ event });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.delete('/clients/:clientId/commitments/:eventId', can('clientplans:delete'), async (req, res, next) => {
  try {
    if (await refuse(req, res, req.params.clientId, { objectType: 'client' })) return undefined;
    await commitmentStore.remove(req.user.tenantId, req.params.eventId);
    await req.audit({
      action: Actions.COMMITMENT_UNRECORDED, outcome: 'ok',
      objectType: 'client', objectId: req.params.clientId,
      detail: { eventId: req.params.eventId },
    });
    return res.json({ ok: true });
  } catch (err) {
    return handle(err, res, next);
  }
});

router.post('/client-plans/:id/end', can('clientplans:add'), async (req, res, next) => {
  try {
    // Read before the write: which client this belongs to is the thing
    // being checked, and checking it afterwards is not a check.
    const before = await planStore.findClientPlan(req.user.tenantId, req.params.id);
    if (!before) return res.status(404).json({ error: 'not found' });
    if (await refuse(req, res, before.clientId,
      { objectType: 'client_plan', objectId: before.id })) return undefined;

    const clientPlan = await planStore.endClientPlan(
      req.user.tenantId, req.params.id, req.body?.endedOn ?? null,
    );
    await req.audit({
      action: Actions.CLIENT_PLAN_CHANGED, outcome: 'ok',
      objectType: 'client', objectId: clientPlan.clientId,
      detail: { planId: clientPlan.planId, change: 'ended' },
    });
    return res.json({ clientPlan });
  } catch (err) {
    return handle(err, res, next);
  }
});

export default router;
