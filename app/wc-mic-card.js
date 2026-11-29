// webchat/wc-mic-card.js — WcMicCard: «Lex can't hear you», the card over the message box when the microphone is
// refused (docs/spec/30-voice.md, «Ошибки разговора в ленте»; ios/Lex/STANDARD.md В7.71).
//
// A voice talk or a dictation asked for the microphone and the browser (or macOS, in the Mac app) said no. A toast
// with «No microphone: Permission denied» left the person with nothing to do; the card says where the switch is and
// keeps two ways on: «Check again» asks for the microphone once more and, given it, goes on with what was pressed
// (onAgain); «Type instead» closes the card and puts the cursor in the field.
//
//   WcMicCard.isDenied(err)          — is this error of getUserMedia a refusal (and not a missing device)?
//   WcMicCard.show({ onAgain })      — the card over the message box (one at a time: a second show replaces it)
//   WcMicCard.hide()
(function (global) {
  'use strict';

  const { el, icon } = WcUI;
  let host = null;

  // The Mac app (macos/Sources/LexShell) shows this page in its own window: the switch is in System Settings there.
  const inMacApp = () => !!(global.webkit && global.webkit.messageHandlers && global.webkit.messageHandlers.lexshell);
  const howTo = () => (inMacApp()
    ? 'Open System Settings → Privacy & Security → Microphone and turn Lex on.'
    : 'In the address bar click the lock → Microphone → Allow.');

  function isDenied(err) {
    const name = err && err.name;
    return name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError';
  }

  function hide() {
    if (!host) host = document.getElementById('wc-mic-card');
    if (!host) return;
    host.hidden = true;
    host.replaceChildren();
  }

  function show(opts) {
    const o = opts || {};
    if (!host) host = document.getElementById('wc-mic-card');
    if (!host) return;
    const again = global.LexMessage.button({ label: 'Check again' });
    const type = global.LexMessage.button({ label: 'Type instead' });
    const line = el('span', { text: 'Microphone access is off. ' + howTo() });
    again.addEventListener('click', async () => {
      again.disabled = true;
      try {
        // Asked again: a browser that was told «Allow» since gives it now; one still refused throws the same.
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        s.getTracks().forEach((t) => t.stop());
        hide();
        if (typeof o.onAgain === 'function') o.onAgain();
      } catch (err) {
        again.disabled = false;
        line.textContent = (isDenied(err) ? 'Still off. ' : 'No microphone found. ') + howTo();
      }
    });
    type.addEventListener('click', () => {
      hide();
      const input = document.getElementById('wc-input');
      if (input) { try { input.focus(); } catch (_) { /* nothing to focus */ } }
    });
    host.replaceChildren(el('.wc-vcard', { role: 'alert' }, [
      icon('micOff'),
      el('.wc-vcard-body', {}, [el('b', { text: 'Lex can’t hear you' }), line, el('.wc-vcard-actions', {}, [again, type])]),
    ]));
    host.hidden = false;
  }

  global.WcMicCard = { isDenied, show, hide };
})(typeof self !== 'undefined' ? self : globalThis);
