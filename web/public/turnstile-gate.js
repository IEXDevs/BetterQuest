(() => {
  const gate = document.querySelector('[data-bq-turnstile-gate]');
  if (!gate) {
    return;
  }

  const card = gate.querySelector('.bq-human-check__card');
  const widget = gate.querySelector('[data-bq-turnstile-widget]');
  const status = gate.querySelector('[data-bq-turnstile-status]');
  const retry = gate.querySelector('[data-bq-turnstile-retry]');
  const siteKey = gate.getAttribute('data-site-key');

  document.documentElement.classList.add('bq-human-check-open');
  if (card) {
    card.focus({ preventScroll: true });
  }

  const setStatus = (message) => {
    if (status) {
      status.textContent = message;
    }
  };

  const showRetry = (message) => {
    setStatus(message);
    if (retry) {
      retry.hidden = false;
    }
  };

  if (retry) {
    retry.addEventListener('click', () => window.location.reload());
  }

  const verifyToken = async (token) => {
    if (retry) {
      retry.hidden = true;
    }
    setStatus('Finishing the check…');

    try {
      const response = await fetch('/__turnstile/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token }),
      });

      if (response.ok) {
        setStatus('You’re verified. Loading BetterQuest…');
        window.setTimeout(() => window.location.reload(), 180);
        return;
      }

      if (response.status === 429) {
        showRetry('Too many attempts. Wait a minute, then try again.');
      } else {
        showRetry('The check didn’t finish. Try again.');
      }
    } catch {
      showRetry('The check didn’t finish. Check your connection and try again.');
    }
  };

  window.bqTurnstileOnload = () => {
    if (!window.turnstile || !widget || !siteKey) {
      showRetry('The security check did not load. Try again.');
      return;
    }

    window.turnstile.render(widget, {
      sitekey: siteKey,
      theme: 'dark',
      size: 'flexible',
      appearance: 'interaction-only',
      callback: verifyToken,
      'error-callback': () => showRetry('The check didn’t finish. Try again.'),
      'expired-callback': () => setStatus('The check expired. One moment…'),
      'timeout-callback': () => showRetry('The check timed out. Try again.'),
    });
  };

  const script = document.createElement('script');
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=bqTurnstileOnload';
  script.async = true;
  script.defer = true;
  script.onerror = () => showRetry('The security check did not load. Check your connection and try again.');
  document.head.appendChild(script);

  window.setTimeout(() => {
    if (!window.turnstile) {
      showRetry('The security check did not load. Check your connection and try again.');
    }
  }, 12000);
})();
