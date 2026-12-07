(function () {
  "use strict";

  function nationalPhone(value) {
    return value.replace(/^\s*\+48[\s.-]*/, '').replace(/[\s().-]/g, '');
  }

  function canonicalPhone(value) {
    const national = nationalPhone(value);
    return /^[0-9]{9}$/.test(national) ? `+48${national}` : null;
  }

  const phoneStates = new WeakMap();
  const phoneMessages = {
    empty: 'Podaj numer telefonu.',
    short: 'Wpisz numer telefonu składający się z 9 cyfr.',
    paste: 'Wklej poprawny numer telefonu: 9 cyfr, opcjonalnie z prefiksem +48.',
  };

  function phoneError(input, reveal = false) {
    const state = phoneStates.get(input);
    const error = state.pasteError ? phoneMessages.paste
      : input.value === '' ? phoneMessages.empty
        : /^[0-9]{9}$/.test(input.value) ? '' : phoneMessages.short;
    input.setCustomValidity(error);
    state.visible ||= reveal;
    state.message.textContent = state.visible ? error : '';
    state.message.hidden = !state.visible || !error;
    input.setAttribute('aria-invalid', String(state.visible && Boolean(error)));
    input.classList.toggle('is-invalid', state.visible && Boolean(error));
    return !error;
  }

  function setPhone(input, value) {
    input.value = nationalPhone(value);
    const state = phoneStates.get(input);
    state.previous = input.value;
    state.pasteError = false;
    phoneError(input);
  }

  function validate(input) {
    if (input.hasAttribute('data-national-phone')) {
      return phoneError(input, true);
    }
    if (input.hasAttribute('data-postal-code')) {
      input.setCustomValidity(input.value.trim().length > 0 && input.value.length <= 32
        ? '' : 'Podaj kod pocztowy (maksymalnie 32 znaki).');
    }
    return input.checkValidity();
  }

  function bind(root = document) {
    root.querySelectorAll('[data-national-phone], [data-postal-code]').forEach(input => {
      if (!input.hasAttribute('data-national-phone')) {
        input.addEventListener('input', () => validate(input));
        return;
      }
      if (phoneStates.has(input)) return;
      let message = document.getElementById(`${input.id}-error`);
      if (!message) {
        message = document.createElement('div');
        message.id = `${input.id}-error`;
      }
      message.className = 'phone-error';
      message.setAttribute('aria-live', 'polite');
      input.parentElement.after(message);
      const describedBy = new Set((input.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
      describedBy.add(message.id);
      input.setAttribute('aria-describedby', [...describedBy].join(' '));
      input.type = 'tel';
      input.inputMode = 'numeric';
      input.autocomplete = 'tel';
      input.maxLength = 9;
      const state = { message, visible: false, pasteError: false, previous: nationalPhone(input.value), start: 0, end: 0 };
      phoneStates.set(input, state);
      input.value = state.previous;
      input.addEventListener('invalid', event => {
        event.preventDefault();
        phoneError(input, true);
      });
      input.addEventListener('blur', () => phoneError(input, true));
      input.addEventListener('beforeinput', event => {
        state.previous = input.value;
        state.start = input.selectionStart;
        state.end = input.selectionEnd;
        if (event.inputType === 'insertText' && event.data
          && (!/^[0-9]+$/.test(event.data)
            || input.value.length - (state.end - state.start) + event.data.length > 9)) {
          event.preventDefault();
        }
      });
      input.addEventListener('paste', event => {
        if (!event.clipboardData) return;
        event.preventDefault();
        const pasted = event.clipboardData.getData('text');
        const number = nationalPhone(pasted);
        const start = input.selectionStart;
        const end = input.selectionEnd;
        if (!/^[0-9]{1,9}$/.test(number)
          || (pasted.includes('+') && number.length !== 9)
          || input.value.length - (end - start) + number.length > 9) {
          state.pasteError = true;
          phoneError(input, true);
          return;
        }
        input.setRangeText(number, start, end, 'end');
        state.pasteError = false;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      input.addEventListener('input', () => {
        const number = nationalPhone(input.value);
        if (!/^[0-9]{0,9}$/.test(number)) {
          input.value = state.previous;
          input.setSelectionRange(state.start, state.end);
          state.pasteError = true;
          state.visible = true;
        } else {
          input.value = number;
          state.previous = number;
          state.pasteError = false;
        }
        phoneError(input);
      });
      phoneError(input);
    });
  }

  window.FormValidation = Object.freeze({ nationalPhone, canonicalPhone, setPhone, validate, bind });
  bind();
}());
