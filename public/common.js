/**
 * Shared client utilities: escaping, server clock offset, WebSocket reconnection, confetti.
 */
document.body.insertAdjacentHTML('afterbegin', `
  <svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">
    <defs>
      <filter id="quiz-button-glass" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency="0.05 0.05" numOctaves="1" seed="1" result="turbulence" />
        <feGaussianBlur in="turbulence" stdDeviation="2" result="blurredNoise" />
        <feDisplacementMap in="SourceGraphic" in2="blurredNoise" scale="70" xChannelSelector="R" yChannelSelector="B" result="displaced" />
        <feGaussianBlur in="displaced" stdDeviation="4" result="finalBlur" />
        <feComposite in="finalBlur" in2="finalBlur" operator="over" />
      </filter>
    </defs>
  </svg>
`);

window.QuizCommon = (() => {
  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatMs(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return '0.0s';
    return `${(ms / 1000).toFixed(1)}s`;
  }

  function createClockSync() {
    let offsetMs = 0;
    return {
      update(serverTime) {
        if (typeof serverTime === 'number' && Number.isFinite(serverTime)) {
          offsetMs = serverTime - Date.now();
        }
      },
      now() {
        return Date.now() + offsetMs;
      },
    };
  }

  function connectSocket({ getHelloPayload, onState, onMasterState, onAuthError, onStatus }) {
    let ws = null;
    let reconnectTimer = null;
    let closed = false;

    function connect() {
      if (closed) return;
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${location.host}/ws`);

      ws.onopen = () => {
        if (onStatus) onStatus(true);
        const hello = getHelloPayload ? getHelloPayload() : null;
        if (hello) {
          ws.send(JSON.stringify(hello));
        }
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === 'state' && onState) onState(msg.payload);
          if (msg.type === 'master_state' && onMasterState) onMasterState(msg.payload);
          if (msg.type === 'auth_error' && onAuthError) onAuthError(msg.error);
        } catch {
          // Ignore malformed message
        }
      };

      ws.onclose = () => {
        if (onStatus) onStatus(false);
        if (!closed) {
          clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(connect, 1500);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    connect();

    return {
      sendHello() {
        if (ws && ws.readyState === WebSocket.OPEN) {
          const hello = getHelloPayload ? getHelloPayload() : null;
          if (hello) ws.send(JSON.stringify(hello));
        }
      },
      close() {
        closed = true;
        clearTimeout(reconnectTimer);
        if (ws) ws.close();
      },
    };
  }

  let confettiRunning = false;
  function launchConfetti(durationMs = 4000) {
    if (confettiRunning || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = document.getElementById('confetti-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    confettiRunning = true;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const colors = ['#a5b6e3', '#7789b8', '#f0f0ec'];
    const pieces = Array.from({ length: 130 }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * -canvas.height,
      w: 7 + Math.random() * 7,
      h: 10 + Math.random() * 8,
      vx: (Math.random() - 0.5) * 3.5,
      vy: 2.5 + Math.random() * 4.5,
      rot: Math.random() * Math.PI * 2,
      vRot: (Math.random() - 0.5) * 0.2,
      color: colors[Math.floor(Math.random() * colors.length)],
    }));

    const endAt = performance.now() + durationMs;

    function frame(now) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const p of pieces) {
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vRot;
        if (p.y > canvas.height && now < endAt - 1200) {
          p.y = -20;
          p.x = Math.random() * canvas.width;
        }
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (now < endAt) {
        requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        confettiRunning = false;
      }
    }

    requestAnimationFrame(frame);
  }

  return {
    escapeHtml,
    formatMs,
    createClockSync,
    connectSocket,
    launchConfetti,
  };
})();
