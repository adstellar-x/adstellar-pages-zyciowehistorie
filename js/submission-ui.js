(function () {
  "use strict";

  const form = document.getElementById('contact-preview-form') || document.querySelector('[data-submission-form]');
  const confirmation = document.getElementById('submission-confirmation');
  const root = form || confirmation;
  if (!root) return;
  const message = document.getElementById('submission-message');
  const firstStep = document.getElementById('contact-step-one') || form?.querySelector('[data-submission-step="contact"]');
  const secondStep = document.getElementById('contact-step-two') || form?.querySelector('[data-submission-step="details"]');
  const editor = document.getElementById('confirmation-editor');
  const choices = document.getElementById('confirmation-choices');
  const editButton = document.getElementById('edit-saved');
  const fieldIds = {
    first_name: 'first-name', last_name: 'last-name', phone: 'phone',
    street: 'street', building_and_apartment: 'building', postal_code: 'postal-code', city: 'city',
  };
  const fields = Object.fromEntries(Object.entries(fieldIds).map(([key, id]) => [
    key, root.querySelector(`[data-submission-field="${key}"]`) || document.getElementById(id),
  ]));
  const messages = {
    storage_unavailable: 'Nie można zapisać danych w tej karcie. Włącz pamięć sesji i spróbuj ponownie. Dane nie zostały usunięte.',
    network_error: 'Nie udało się sprawdzić zgłoszenia. Kliknij «Sprawdź ponownie».',
    invalid_response: 'Nie udało się odczytać zgłoszenia. Kliknij «Sprawdź ponownie».',
    stale_revision: 'Dane na serwerze zmieniły się. Pobrano aktualną wersję. Sprawdź swoje dane i ponów zapis.',
    pending_operation: 'Najpierw ponów poprzedni zapis. Wyślemy dokładnie te same dane.',
    read_only: 'To zgłoszenie jest zamknięte. Dane można tylko przeglądać.',
    missing_submission: 'Nie znaleziono zgłoszenia w tej karcie. Wróć do formularza.',
    configuration_invalid: 'Formularz jest chwilowo niedostępny. Spróbuj ponownie później.',
    environment_mismatch: 'Formularz jest chwilowo niedostępny. Spróbuj ponownie później.',
  };
  let client;
  let working = true;
  let second = false;
  let storageFailed = false;
  let unsavedDraft = null;
  let hasError = false;
  let verifying = false;
  let fatal = false;
  let editorOpen = false;
  let eligibilityChecked = false;
  let redirecting = false;
  let autosaveTimer = null;
  const primaryButtons = [...root.querySelectorAll('[data-submission-primary]')];
  const normalLabels = new Map(primaryButtons.map(button => [button, button.textContent]));

  function recoveryMode() {
    if (storageFailed || client?.blocked || !client) return 'verify';
    if (client.hasPendingDraft && client.busy && !client.autosaveHalted) return null;
    return client.state.pending ? 'replay' : null;
  }

  function placeMessage() {
    activePrimary().closest('.submission-actions').before(message);
  }

  function activePrimary() {
    return (form ? second ? secondStep : firstStep : editorOpen && eligibilityChecked ? editor : choices)
      .querySelector('[data-submission-primary]');
  }

  function renderConfirmation() {
    if (!confirmation) return;
    const view = client?.state.view;
    const usable = eligibilityChecked && view && !client.blocked && !fatal;
    const closed = client?.closed;
    const status = document.getElementById('submission-status');
    const heading = document.getElementById('submission-heading');
    const productText = document.getElementById('product-text');
    const summary = document.getElementById('saved-summary');
    summary.hidden = !usable;
    const values = { ...view?.contact, ...view?.address };
    summary.querySelectorAll('[data-saved-field]').forEach(element => {
      element.textContent = values[element.dataset.savedField] ?? '—';
    });
    const confirmed = usable && view.status === 'confirmed';
    confirmation.querySelector('.confirmation-layout').classList.toggle('confirmation-layout-final', Boolean(usable && closed));
    status.dataset.status = usable ? view.status : 'unavailable';
    status.textContent = working ? 'Sprawdzanie zgłoszenia'
      : confirmed ? 'Zgłoszenie potwierdzone'
        : usable && closed ? 'Zgłoszenie zamknięte'
          : usable && view.status === 'awaiting_confirmation' ? 'Dane oczekują na potwierdzenie'
            : usable ? 'Zapisano dane kontaktowe' : 'Nie można potwierdzić zgłoszenia';
    heading.textContent = confirmed ? 'GOTOWE! 🎉' : usable && closed
      ? 'Zgłoszenie zamknięte' : 'Potwierdź swoje dane';
    productText.hidden = !usable || Boolean(closed && !confirmed);
    editor.hidden = !eligibilityChecked || !editorOpen || Boolean(closed);
    choices.hidden = (eligibilityChecked && Boolean(closed) && !client?.blocked)
      || (eligibilityChecked && editorOpen);
    choices.querySelector('h3').hidden = !usable || view.status !== 'awaiting_confirmation';
    editButton.hidden = !usable || view.status !== 'awaiting_confirmation' || Boolean(client?.state.pending);
    editButton.setAttribute('aria-expanded', String(editorOpen));
    if (!usable || view.status !== 'awaiting_confirmation') {
      primaryButtons.forEach(button => {
        if (!recoveryMode()) button.disabled = true;
      });
    }
    if (usable && closed && !client?.blocked) {
      // Keep the authoritative closed message visible outside hidden action panels.
      confirmation.append(message);
    }
  }

  function readDraft() {
    return {
      contact: {
        first_name: fields.first_name.value,
        last_name: fields.last_name.value,
        phone: fields.phone.value,
      },
      address: {
        street: fields.street.value,
        building_and_apartment: fields.building_and_apartment.value,
        postal_code: fields.postal_code.value,
        city: fields.city.value,
      },
    };
  }

  function fill(draft) {
    Object.entries({ ...draft.contact, ...draft.address }).forEach(([key, value]) => {
      if (key === 'phone') window.FormValidation.setPhone(fields.phone, value ?? '');
      else if (fields[key]) fields[key].value = value ?? '';
    });
  }

  function setStep(value) {
    second = value;
    if (form) {
      firstStep.hidden = second;
      secondStep.hidden = !second;
      const progress = form.querySelector('[data-form-progress]');
      if (progress) progress.textContent = `Krok ${second ? 2 : 1} z 2`;
    }
  }

  function render() {
    if (confirmation && client?.closed) editorOpen = false;
    placeMessage();
    const closed = client?.closed;
    const pending = Boolean(client?.state.pending);
    const blockingPending = pending && !client?.hasPendingDraft;
    const disabled = working || !client || storageFailed || client.blocked || closed || fatal || blockingPending;
    root.setAttribute('aria-busy', String(working));
    root.dataset.state = working ? 'loading' : closed ? 'readonly'
      : storageFailed || client?.blocked || pending || hasError ? 'error' : 'ready';
    root.querySelectorAll('input').forEach(input => { input.disabled = Boolean(disabled); });
    root.querySelectorAll('button').forEach(button => {
      button.disabled = Boolean(disabled);
    });
    if (form) {
      firstStep.disabled = Boolean(working || closed || second);
      secondStep.disabled = Boolean(working || closed || !second);
      if (firstStep.tagName !== 'FIELDSET') {
        firstStep.querySelectorAll('input').forEach(input => { input.disabled ||= second; });
        secondStep.querySelectorAll('input').forEach(input => { input.disabled ||= !second; });
      }
    }
    const recovery = recoveryMode();
    primaryButtons.forEach(button => {
      const active = button === activePrimary();
      button.dataset.recovery = String(active && Boolean(recovery) && !closed);
      button.disabled = !active || working || (Boolean(closed) && recovery !== 'verify') || fatal;
      button.textContent = !active ? normalLabels.get(button)
        : working ? verifying ? 'Sprawdzanie…' : 'Zapisywanie…'
        : closed && recovery !== 'verify' ? normalLabels.get(button)
          : recovery === 'replay' ? 'Ponów'
            : recovery === 'verify' ? 'Sprawdź ponownie' : normalLabels.get(button);
    });
    if (confirmation && !client?.state.identity && !recovery) {
      root.querySelectorAll('button').forEach(button => { button.disabled = true; });
    }
    if (closed && !client?.blocked && !fatal && (!confirmation || eligibilityChecked)) {
      fill({ contact: client.state.view.contact, address: client.state.view.address || {} });
      message.textContent = client.state.view.status === 'confirmed'
        ? 'Zgłoszenie potwierdzone'
        : 'Zgłoszenie zamknięte. Dane można tylko przeglądać.';
    }
    renderConfirmation();
  }

  function showError(error) {
    storageFailed = error.code === 'storage_unavailable';
    fatal = ['configuration_invalid', 'environment_mismatch'].includes(error.code);
    hasError = true;
    placeMessage();
    root.dataset.state = 'error';
    message.textContent = recoveryMode() === 'replay'
      ? 'Nie udało się potwierdzić zapisu. Kliknij «Ponów».'
      : messages[error.code]
      || 'Nie udało się zapisać danych. Sprawdź formularz i spróbuj ponownie.';
    if (storageFailed) {
      const button = activePrimary();
      button.dataset.recovery = 'true';
      button.disabled = working;
      button.textContent = 'Sprawdź ponownie';
    }
    if (fatal) primaryButtons.forEach(button => { button.disabled = true; });
  }

  function validate(keys) {
    for (const key of keys) {
      const input = fields[key];
      if (key !== 'phone' && key !== 'postal_code') input.value = input.value.trim();
      window.FormValidation.validate(input);
      input.setAttribute('aria-invalid', String(!input.checkValidity()));
      input.classList.toggle('is-invalid', !input.checkValidity());
      if (key === 'phone') {
        if (!input.checkValidity()) {
          input.focus();
          return false;
        }
      } else if (!input.reportValidity()) return false;
    }
    return true;
  }

  async function run(action) {
    if (working) return;
    working = true;
    verifying = false;
    storageFailed = false;
    hasError = false;
    message.textContent = '';
    render();
    try {
      const kind = await action();
      unsavedDraft = null;
      if (client.state.stage === 'thankyou' && form) {
        window.location.assign('/thankyou/');
        return;
      }
      setStep(client.state.stage !== 'contact');
      fill(client.state.draft);
      message.textContent = kind === 'confirm' ? 'Zgłoszenie potwierdzone.'
        : ['create', 'contact'].includes(kind) ? '' : 'Dane zapisane.';
    } catch (error) {
      showError(error);
    } finally {
      working = false;
      render();
    }
  }

  async function restore() {
    if (client?.busy && !client.autosaveTask) return;
    working = true;
    verifying = true;
    if (confirmation) eligibilityChecked = false;
    hasError = false;
    message.textContent = '';
    render();
    try {
      if (!client) client = new window.SubmissionClient(window.FormConfig);
      if (client.autosaveTask) await client.autosaveTask.catch(() => {});
      if (confirmation) {
        if (!client.state.identity) {
          redirecting = true;
          window.location.replace('/');
          return;
        }
        // Check before updating the journal: an ineligible redirect must preserve it exactly.
        const view = await client.transport.request(client.state.identity);
        if (['partial', 'abandoned'].includes(view.status)) {
          redirecting = true;
          window.location.replace('/');
          return;
        }
        if (!['awaiting_confirmation', 'confirmed'].includes(view.status)) {
          const error = new Error('invalid_response');
          error.code = 'invalid_response';
          throw error;
        }
        client.update({
          view, creationRejected: false,
          ...(!client.state.pending ? { draft: client.mergeSaved(view) } : {}),
          ...(view.status === 'confirmed' ? { pending: null, stage: 'thankyou' } : {}),
        });
        if (!client.state.pending) client.rememberServerProgress(view);
        client.blocked = false;
        eligibilityChecked = true;
      }
      editorOpen = Boolean(client.state.editorOpen);
      if (unsavedDraft) {
        client.saveDraft(unsavedDraft);
        unsavedDraft = null;
      }
      fill(client.state.draft);
      setStep(client.state.stage !== 'contact');
      if (!confirmation) await client.refresh();
      storageFailed = false;
      fill(client.state.draft);
      setStep(client.state.stage !== 'contact');
      message.textContent = client.state.pending
        ? 'Nie udało się potwierdzić zapisu. Kliknij «Ponów».'
        : confirmation && !client.state.identity ? messages.missing_submission : '';
    } catch (error) {
      if (confirmation && error.code === 'not_found' && error.status === 404) {
        redirecting = true;
        window.location.replace('/');
        return;
      }
      if (confirmation && client) client.blocked = true;
      showError(error);
    } finally {
      working = redirecting;
      render();
    }
  }

  function reportAutosaveError(error) {
    if (error.code === 'storage_unavailable') {
      unsavedDraft = readDraft();
      showError(error);
      render();
      return;
    }
    hasError = true;
    placeMessage();
    message.textContent = recoveryMode() === 'replay'
      ? 'Nie udało się potwierdzić zapisu. Kliknij «Ponów».'
      : messages[error.code] || 'Nie udało się zapisać wersji roboczej. Dane pozostają w tej karcie.';
    render();
  }

  function flushAutosave() {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
    if (!form || working || !client || client.closed || client.blocked) return;
    client.autosave(readDraft()).catch(reportAutosaveError);
  }

  function scheduleAutosave() {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(flushAutosave, 1000);
  }

  root.addEventListener('input', event => {
    if (working || !client || client.closed) return;
    if (!event.target.hasAttribute('data-national-phone')) event.target.setAttribute('aria-invalid', 'false');
    if (!event.target.hasAttribute('data-national-phone')) event.target.classList.remove('is-invalid');
    unsavedDraft = readDraft();
    const recoveringStorage = storageFailed;
    try {
      client.saveDraft(unsavedDraft);
      unsavedDraft = null;
      storageFailed = false;
      if (form) scheduleAutosave();
      if (recoveringStorage) {
        hasError = false;
        message.textContent = '';
        render();
      }
    } catch (error) {
      showError(error);
      // Keep editable values on a storage failure; the next write must pass storage again.
    }
  });

  root.addEventListener('focusout', event => {
    if (form && Object.values(fields).includes(event.target)) flushAutosave();
  });

  function recover() {
    if (working || fatal) return true;
    const mode = recoveryMode();
    if (mode === 'replay' && client.hasPendingDraft) {
      const keys = second ? ['street', 'building_and_apartment', 'postal_code', 'city']
        : ['first_name', 'last_name', 'phone'];
      keys.forEach(key => window.FormValidation.validate(fields[key]));
      // A valid Next/submit coordinates replay and explicit submission in write().
      if (keys.every(key => fields[key].checkValidity())) return false;
      run(() => client.recoverDraft(readDraft()));
    } else if (mode === 'replay') {
      run(() => client.retry());
    } else if (mode === 'verify') {
      restore();
    }
    return Boolean(mode) || Boolean(client?.closed);
  }

  if (form) {
    const next = () => {
      if (working || recover()) return;
      if (validate(['first_name', 'last_name', 'phone'])) {
        const draft = readDraft();
        run(() => client.write('contact', draft));
      }
    };
    (document.getElementById('contact-next') || form.querySelector('[data-form-next]')).addEventListener('click', next);
    (document.getElementById('contact-back') || form.querySelector('[data-form-back]')).addEventListener('click', () => {
      setStep(false);
      try { client.saveDraft(readDraft(), 'contact', true); } catch (error) { showError(error); }
      render();
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (working || recover()) return;
      if (!second) {
        next();
        return;
      }
      // Disabled, hidden contact fields were already persisted by Next.
      if (!validate(['street', 'building_and_apartment', 'postal_code', 'city'])) return;
      const draft = readDraft();
      run(() => client.write('details', draft));
    });
  } else {
    editButton.addEventListener('click', () => {
      if (working || client?.closed || client?.blocked || client?.state.pending || fatal) return;
      editorOpen = true;
      try { client.update({ editorOpen: true }); } catch (error) { showError(error); }
      render();
      fields.first_name.focus();
    });
    document.getElementById('confirm-saved').addEventListener('click', () => {
      if (working || recover()) return;
      const view = client.state.view;
      if (view?.status !== 'awaiting_confirmation' || !view.address) return;
      const draft = {
        contact: { ...view.contact, phone: window.FormValidation.nationalPhone(view.contact.phone) },
        address: { ...view.address },
      };
      run(() => client.write('confirm', draft));
    });
    confirmation.addEventListener('submit', event => {
      event.preventDefault();
      if (working || recover() || !validate(Object.keys(fields))) return;
      if (!editorOpen || client.state.view?.status !== 'awaiting_confirmation') return;
      const draft = readDraft();
      run(() => client.write('confirm', draft));
    });
  }
  window.addEventListener('pageshow', () => {
    if (!working) restore();
  });
  restore();
}());
