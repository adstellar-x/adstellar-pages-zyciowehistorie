(function () {
  "use strict";

  const CONTACT_FIELDS = ['first_name', 'last_name', 'phone'];
  const ADDRESS_FIELDS = ['street', 'building_and_apartment', 'postal_code', 'city'];
  const ALL_FIELDS = [...CONTACT_FIELDS, ...ADDRESS_FIELDS];
  const FIELD_GROUP = Object.fromEntries([
    ...CONTACT_FIELDS.map(field => [field, 'contact']),
    ...ADDRESS_FIELDS.map(field => [field, 'address']),
  ]);
  const PROGRESS = ['contact_details_not_submitted', 'address_not_submitted', 'both_steps_submitted'];
  const METHODS = {
    draft_create: 'POST', draft: 'PATCH', create: 'POST',
    contact: 'PATCH', details: 'PUT', confirm: 'POST',
  };

  class SubmissionError extends Error {
    constructor(code, status = 0) {
      super(code);
      this.code = code;
      this.status = status;
    }
  }

  function isDraftOperation(kind) {
    return kind === 'draft_create' || kind === 'draft';
  }

  function valueOf(draft, field) {
    return draft?.[FIELD_GROUP[field]]?.[field] ?? '';
  }

  function normalizedValue(field, value) {
    if (value === null || value === undefined || String(value).trim() === '') return null;
    const text = String(value).trim();
    return field === 'phone' ? window.FormValidation.canonicalPhone(text) || text : text;
  }

  function sameValue(field, first, second) {
    return normalizedValue(field, first) === normalizedValue(field, second);
  }

  function displayValue(field, value) {
    if (value === null || value === undefined) return '';
    return field === 'phone' ? window.FormValidation.nationalPhone(value) : value;
  }

  function hasDraftValue(draft) {
    return ALL_FIELDS.some(field => normalizedValue(field, valueOf(draft, field)) !== null);
  }

  function flattenDraft(draft) {
    return Object.fromEntries(ALL_FIELDS.map(field => [field, valueOf(draft, field)]));
  }

  function fieldsFromView(view) {
    return Object.fromEntries(ALL_FIELDS.map(field => [
      field, view?.[FIELD_GROUP[field]]?.[field] ?? null,
    ]));
  }

  function operationSnapshot(operation) {
    try {
      const payload = JSON.parse(operation.body);
      if (isDraftOperation(operation.kind)) return payload.draft || {};
      if (operation.kind === 'create' || operation.kind === 'contact') return payload.contact || {};
      if (operation.kind === 'details') return payload.address || {};
      return { ...(payload.contact || {}), ...(payload.address || {}) };
    } catch {
      return {};
    }
  }

  class SessionStore {
    constructor(key, preview, formKey) {
      this.key = key;
      this.preview = preview;
      this.formKey = formKey;
    }

    load() {
      try {
        const raw = sessionStorage.getItem(this.key);
        if (!this.preview && (!raw || !JSON.parse(raw).identity)) {
          const legacy = sessionStorage.getItem(`form:${this.formKey}:v1`);
          if (legacy && JSON.parse(legacy).identity) throw new SubmissionError('environment_mismatch');
          const prefix = `form:${this.formKey}:v2:`;
          for (let index = 0; index < sessionStorage.length; index++) {
            const key = sessionStorage.key(index);
            if (key !== this.key && key.startsWith(prefix)
              && JSON.parse(sessionStorage.getItem(key)).pending) {
              throw new SubmissionError('environment_mismatch');
            }
          }
        }
        if (!raw) return {
          version: 1, identity: null, view: null, pending: null,
          stage: 'contact', localBack: false, conversionSent: false,
          draft: { contact: {}, address: {} },
        };
        const state = JSON.parse(raw);
        const pending = state.pending;
        const expectedPath = pending?.kind === 'draft_create' ? '/draft'
          : pending?.kind === 'create' ? ''
          : pending?.kind === 'draft' ? `/${state.identity?.id}/draft`
            : `/${state.identity?.id}/${pending?.kind}`;
        if (state.version !== 1 || !state.draft?.contact || !state.draft?.address
          || !['contact', 'details', 'thankyou'].includes(state.stage)
          || (state.identity && (!/^[0-9a-f-]{36}$/.test(state.identity.id)
            || typeof state.identity.token !== 'string'
            || !/^[\x21-\x7e]{32,512}$/.test(state.identity.token)))
          || (pending && (!state.identity || typeof pending.body !== 'string'
            || !/^[0-9a-f-]{36}$/.test(pending.key)
            || !Object.hasOwn(METHODS, pending.kind) || pending.method !== METHODS[pending.kind]
            || pending.path !== expectedPath))
          || (state.view && (!state.identity || state.view.submission_id !== state.identity.id
            || !Number.isInteger(state.view.revision) || typeof state.view.status !== 'string'))) {
          throw new Error('Invalid session');
        }
        if (pending) JSON.parse(pending.body);
        return {
          localBack: false, conversionSent: false, ...state,
        };
      } catch (error) {
        if (error instanceof SubmissionError) throw error;
        throw new SubmissionError('storage_unavailable');
      }
    }

    save(state) {
      try {
        sessionStorage.setItem(this.key, JSON.stringify(state));
      } catch {
        throw new SubmissionError('storage_unavailable');
      }
    }
  }

  class Transport {
    constructor(config) {
      this.config = config;
      this.base = `${config.apiBaseUrl}/v1/forms/${encodeURIComponent(config.formKey)}/submissions`;
    }

    async request(identity, operation = null) {
      try {
        window.FormEnvironment.validate(this.config);
        if (new URL(this.base).origin !== this.config.apiBaseUrl) throw new Error('Invalid target');
      } catch {
        throw new SubmissionError('configuration_invalid');
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      try {
        const response = await fetch(this.base + (operation?.path ?? `/${identity.id}`), {
          method: operation?.method ?? 'GET',
          headers: {
            Authorization: `Bearer ${identity.token}`,
            ...(operation ? { 'Content-Type': 'application/json', 'Idempotency-Key': operation.key } : {}),
          },
          ...(operation ? { body: operation.body } : {}),
          signal: controller.signal,
          credentials: 'omit',
          redirect: 'error',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
        });
        let data;
        try {
          data = await response.json();
        } catch {
          throw new SubmissionError('invalid_response', response.status);
        }
        if (!response.ok) {
          throw new SubmissionError(data.error?.code ?? 'request_failed', response.status);
        }
        const contactValid = data.contact && CONTACT_FIELDS.every(key =>
          data.contact[key] === null || typeof data.contact[key] === 'string');
        const addressValid = data.address === null || (data.address && ADDRESS_FIELDS.every(key =>
          data.address[key] === null || typeof data.address[key] === 'string'));
        const statusValid = ['partial', 'awaiting_confirmation', 'confirmed', 'abandoned'].includes(data.status);
        if (data.submission_id !== identity.id || !Number.isInteger(data.revision)
          || data.revision < 1 || !statusValid || !PROGRESS.includes(data.progress)
          || !contactValid || !addressValid
          || (data.project_number !== null && typeof data.project_number !== 'string')) {
          throw new SubmissionError('invalid_response', response.status);
        }
        if (['create', 'draft_create'].includes(operation?.kind) && response.status !== 201) {
          throw new SubmissionError('invalid_response', response.status);
        }
        return data;
      } catch (error) {
        if (error instanceof SubmissionError) throw error;
        throw new SubmissionError('network_error');
      } finally {
        clearTimeout(timeout);
      }
    }
  }

  class SubmissionClient {
    constructor(config) {
      let storageKey;
      try {
        storageKey = window.FormEnvironment.validate(config);
      } catch {
        throw new SubmissionError('configuration_invalid');
      }
      this.store = new SessionStore(storageKey, config.environment === 'preview', config.formKey);
      this.transport = new Transport(config);
      this.state = this.store.load();
      // Deployed pre-autosave views only existed after explicit contact success.
      if (this.state.view && !Object.hasOwn(this.state.view, 'progress')) {
        this.state.conversionSent = true;
      }
      if (this.state.pending?.kind === 'create'
        && this.state.pending.firstStepConversion === undefined && !this.state.view) {
        this.state.pending.firstStepConversion = !this.state.conversionSent;
      }
      this.busy = false;
      this.blocked = false;
      this.autosaveTask = null;
      this.autosaveRequested = false;
      this.autosaveHalted = isDraftOperation(this.state.pending?.kind);
      this.explicitBarrier = false;
      this.lastStepOneWasFirst = false;
    }

    get closed() {
      return ['confirmed', 'abandoned'].includes(this.state.view?.status)
        || Boolean(this.state.view?.closed_at);
    }

    get hasPendingDraft() {
      return isDraftOperation(this.state.pending?.kind);
    }

    update(changes) {
      const next = { ...this.state, ...changes };
      this.store.save(next);
      this.state = next;
    }

    saveDraft(draft, stage = this.state.stage, localBack = this.state.localBack) {
      this.update({ draft, stage, localBack });
    }

    mergeSaved(view, localDraft = this.state.draft, previousView = this.state.view, snapshot = null) {
      const merged = { contact: { ...localDraft.contact }, address: { ...localDraft.address } };
      const serverValues = fieldsFromView(view);
      const previousValues = fieldsFromView(previousView);
      for (const field of ALL_FIELDS) {
        const local = valueOf(merged, field);
        const acknowledged = sameValue(field, local, previousValues[field]);
        const operationValue = snapshot && Object.hasOwn(snapshot, field)
          && sameValue(field, local, snapshot[field]);
        if (acknowledged || operationValue) {
          merged[FIELD_GROUP[field]][field] = displayValue(field, serverValues[field]);
        }
      }
      return merged;
    }

    rememberServerProgress(view) {
      const knownSubmitted = view.progress !== 'contact_details_not_submitted'
        || ['awaiting_confirmation', 'confirmed'].includes(view.status);
      const stage = view.progress === 'contact_details_not_submitted' ? 'contact'
        : this.state.localBack ? 'contact'
          : this.state.stage === 'contact' ? 'details' : this.state.stage;
      if (knownSubmitted && !this.state.conversionSent) {
        this.update({ conversionSent: true, stage });
      } else if (stage !== this.state.stage) {
        this.update({ stage });
      }
    }

    async refresh() {
      if (this.busy) return;
      this.busy = true;
      try {
        if (!this.state.identity) {
          this.store.save(this.state);
          return;
        }
        const previousView = this.state.view;
        const view = await this.transport.request(this.state.identity);
        const closed = ['confirmed', 'abandoned'].includes(view.status) || Boolean(view.closed_at);
        this.update({
          view,
          creationRejected: false,
          ...(!this.state.pending ? { draft: this.mergeSaved(view, this.state.draft, previousView) } : {}),
          ...(closed ? {
            pending: null, stage: 'thankyou',
            draft: {
              contact: Object.fromEntries(CONTACT_FIELDS.map(field => [field, displayValue(field, view.contact[field])])),
              address: Object.fromEntries(ADDRESS_FIELDS.map(field => [field, displayValue(field, view.address?.[field])])),
            },
          } : {}),
        });
        if (!this.state.pending) this.rememberServerProgress(view);
        this.blocked = false;
      } catch (error) {
        if (error.status === 404 && !this.state.view
          && (this.state.pending?.kind === 'create' || this.state.pending?.kind === 'draft_create'
            || this.state.creationRejected)) {
          this.blocked = false;
          return;
        }
        this.blocked = true;
        throw error;
      } finally {
        this.busy = false;
      }
    }

    draftChanges(draft) {
      const local = flattenDraft(draft);
      if (!this.state.view) return Object.fromEntries(ALL_FIELDS
        .filter(field => normalizedValue(field, local[field]) !== null)
        .map(field => [field, local[field]]));
      const server = fieldsFromView(this.state.view);
      return Object.fromEntries(ALL_FIELDS
        .filter(field => !sameValue(field, local[field], server[field]))
        .map(field => [field, normalizedValue(field, local[field]) === null ? null : local[field]]));
    }

    createIdentity() {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      return {
        id: crypto.randomUUID(),
        token: Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join(''),
      };
    }

    async sendDraft(draft) {
      const changes = this.draftChanges(draft);
      if (!Object.keys(changes).length) return null;
      if (!this.state.identity || (!this.state.view && this.state.creationRejected)) {
        if (!hasDraftValue(draft)) return null;
        const identity = this.state.identity || this.createIdentity();
        const operation = {
          kind: 'draft_create', method: 'POST', path: '/draft',
          key: crypto.randomUUID(),
          body: JSON.stringify({ submission_id: identity.id, draft: changes }),
        };
        this.update({ identity, pending: operation });
      } else {
        if (!this.state.view) return null;
        const operation = {
          kind: 'draft', method: 'PATCH', path: `/${this.state.identity.id}/draft`,
          key: crypto.randomUUID(),
          body: JSON.stringify({ expected_revision: this.state.view.revision, draft: changes }),
        };
        this.update({ pending: operation });
      }
      return this.retry();
    }

    autosave(draft) {
      if (this.closed) return Promise.resolve();
      this.saveDraft(draft);
      if (this.state.pending && !this.hasPendingDraft) return Promise.resolve();
      if (this.hasPendingDraft) {
        if (this.busy && this.autosaveTask && !this.autosaveHalted && !this.explicitBarrier) {
          this.autosaveRequested = true;
          return this.autosaveTask;
        }
        return Promise.resolve();
      }
      this.autosaveHalted = false;
      this.autosaveRequested = true;
      if (this.explicitBarrier) return Promise.resolve();
      if (!this.autosaveTask) {
        this.autosaveTask = this.drainAutosaves().finally(() => {
          this.autosaveTask = null;
        });
      }
      return this.autosaveTask;
    }

    async drainAutosaves() {
      while (this.autosaveRequested && !this.autosaveHalted && !this.explicitBarrier) {
        this.autosaveRequested = false;
        const draft = this.state.draft;
        try {
          await this.sendDraft(draft);
        } catch (error) {
          this.autosaveHalted = true;
          throw error;
        }
      }
    }

    async recoverDraft(draft) {
      this.saveDraft(draft);
      this.explicitBarrier = true;
      this.autosaveRequested = false;
      try {
        if (this.autosaveTask) await this.autosaveTask.catch(() => {});
        if (this.hasPendingDraft) await this.retry();
        if (!this.closed && !this.blocked) await this.sendDraft(this.state.draft);
        return 'draft';
      } finally {
        this.explicitBarrier = false;
        this.autosaveHalted = this.hasPendingDraft;
      }
    }

    async write(kind, draft) {
      if (this.blocked || this.closed) throw new SubmissionError('read_only');
      if (this.state.pending && !this.hasPendingDraft) throw new SubmissionError('pending_operation');
      this.explicitBarrier = true;
      this.autosaveRequested = false;
      this.autosaveHalted = true;
      try {
        this.saveDraft(draft);
        if (this.autosaveTask) await this.autosaveTask.catch(() => {});
        if (this.state.pending && this.hasPendingDraft) await this.retry();
        if (this.state.pending) {
          const pendingKind = this.state.pending.kind;
          await this.retry();
          if (kind === 'contact' && ['create', 'contact'].includes(pendingKind)
            && this.state.view?.progress !== 'contact_details_not_submitted'
            && ALL_FIELDS.slice(0, CONTACT_FIELDS.length).every(field =>
              sameValue(field, valueOf(draft, field), fieldsFromView(this.state.view)[field]))) {
            return pendingKind;
          }
        }
        return await this.writeExplicit(kind, draft);
      } finally {
        this.explicitBarrier = false;
        this.autosaveRequested = false;
        this.autosaveHalted = this.hasPendingDraft;
      }
    }

    async writeExplicit(kind, draft) {
      if (this.blocked || this.closed) throw new SubmissionError('read_only');
      const identity = this.state.identity || this.createIdentity();
      const contact = {
        ...draft.contact,
        phone: window.FormValidation.canonicalPhone(draft.contact.phone),
      };
      const revision = this.state.view?.revision;
      let method;
      let path;
      let payload;
      if (kind === 'contact' && (!this.state.view || this.state.creationRejected)) {
        method = 'POST';
        path = '';
        payload = { submission_id: identity.id, contact };
        kind = 'create';
      } else {
        if (!Number.isInteger(revision)) throw new SubmissionError('missing_submission');
        method = kind === 'details' ? 'PUT' : kind === 'confirm' ? 'POST' : 'PATCH';
        path = `/${identity.id}/${kind}`;
        payload = {
          expected_revision: revision,
          ...(kind !== 'details' ? { contact } : {}),
          ...(kind !== 'contact' ? { address: draft.address } : {}),
        };
      }
      const wasFirstStepKnown = this.state.conversionSent
        || this.state.view?.progress === 'address_not_submitted'
        || this.state.view?.progress === 'both_steps_submitted'
        || ['awaiting_confirmation', 'confirmed'].includes(this.state.view?.status)
        || ['details', 'thankyou'].includes(this.state.stage);
      this.lastStepOneWasFirst = ['create', 'contact'].includes(kind) && !wasFirstStepKnown;
      const operation = {
        kind, method, path, key: crypto.randomUUID(), body: JSON.stringify(payload),
        firstStepConversion: this.lastStepOneWasFirst,
      };
      this.update({ identity, pending: operation });
      return this.retry();
    }

    async retry() {
      if (this.busy) throw new SubmissionError('operation_in_progress');
      if (this.blocked || this.closed) throw new SubmissionError('read_only');
      const operation = this.state.pending;
      if (!operation) throw new SubmissionError('missing_operation');
      this.busy = true;
      const previousView = this.state.view;
      const snapshot = operationSnapshot(operation);
      try {
        const view = await this.transport.request(this.state.identity, operation);
        if (operation.kind === 'confirm'
          && !(['confirmed', 'abandoned'].includes(view.status) || view.closed_at)) {
          throw new SubmissionError('invalid_response');
        }
        const closed = ['confirmed', 'abandoned'].includes(view.status) || Boolean(view.closed_at);
        const explicitStepOne = ['create', 'contact'].includes(operation.kind);
        const knownBefore = this.state.conversionSent
          || previousView?.progress === 'address_not_submitted'
          || previousView?.progress === 'both_steps_submitted'
          || ['awaiting_confirmation', 'confirmed'].includes(previousView?.status)
          || ['details', 'thankyou'].includes(this.state.stage);
        this.lastStepOneWasFirst = explicitStepOne && !this.state.conversionSent
          && (operation.firstStepConversion ?? !knownBefore);
        let draft = this.mergeSaved(view, this.state.draft, previousView, snapshot);
        if (closed) {
          draft = {
            contact: Object.fromEntries(CONTACT_FIELDS.map(field => [field, displayValue(field, view.contact[field])])),
            address: Object.fromEntries(ADDRESS_FIELDS.map(field => [field, displayValue(field, view.address?.[field])])),
          };
        }
        const successfulContact = explicitStepOne && view.progress !== 'contact_details_not_submitted';
        const stage = closed ? 'thankyou'
          : view.progress === 'contact_details_not_submitted' ? 'contact'
            : view.status === 'awaiting_confirmation' && operation.kind !== 'contact' ? 'thankyou'
              : explicitStepOne || this.state.stage === 'thankyou' ? 'details' : this.state.stage;
        this.update({
          view, pending: null, creationRejected: false, draft,
          // Exact replay acknowledges the operation even if later edits invalidated its progress.
          ...(explicitStepOne ? { conversionSent: true } : {}),
          ...(successfulContact ? { localBack: false } : {}),
          ...(explicitStepOne ? { stage } : {}),
          ...(['details', 'confirm'].includes(operation.kind) ? { stage } : {}),
          ...(closed ? { stage: 'thankyou' } : {}),
        });
        return operation.kind;
      } catch (error) {
        if ([409, 412].includes(error.status)
          || ['stale_revision', 'revision_conflict', 'submission_closed'].includes(error.code)) {
          let view;
          try {
            view = await this.transport.request(this.state.identity);
          } catch (refreshError) {
            this.blocked = true;
            throw refreshError;
          }
          const closed = ['confirmed', 'abandoned'].includes(view.status) || Boolean(view.closed_at);
          const reconciledDraft = this.mergeSaved(view, this.state.draft, previousView);
          this.update({
            view, pending: null,
            draft: closed ? {
              contact: Object.fromEntries(CONTACT_FIELDS.map(field => [field, displayValue(field, view.contact[field])])),
              address: Object.fromEntries(ADDRESS_FIELDS.map(field => [field, displayValue(field, view.address?.[field])])),
            } : reconciledDraft,
            ...(closed ? { stage: 'thankyou' } : {}),
          });
          if (closed) this.blocked = false;
          throw new SubmissionError(closed ? 'read_only' : 'stale_revision');
        }
        if (error.status >= 400 && error.status < 500
          && error.code !== 'invalid_response' && ![408, 425, 429].includes(error.status)) {
          this.update({
            pending: null,
            ...(['create', 'draft_create'].includes(operation.kind) && error.status === 422 && !this.state.view
              ? { creationRejected: true } : {}),
          });
          if ([401, 403, 404, 410].includes(error.status)) this.blocked = true;
        }
        throw error;
      } finally {
        this.busy = false;
      }
    }
  }

  window.SubmissionClient = SubmissionClient;
}());
