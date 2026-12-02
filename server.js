const http = require('http');
const os = require('os');
const path = require('path');
const express = require('express');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');
const { QuizStore } = require('./lib/quizStore');

const DEFAULT_PORT = Number(process.env.PORT) || 3000;
const DEFAULT_PIN = process.env.MASTER_PIN || 'KGEC2026';

function getLanAddresses() {
  const nets = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      const isIPv4 = net.family === 'IPv4' || net.family === 4;
      if (isIPv4 && !net.internal) {
        addresses.push({ interface: name, address: net.address });
      }
    }
  }
  return addresses;
}

function createQuizServer(options = {}) {
  const port = options.port ?? DEFAULT_PORT;
  const masterPin = options.masterPin ?? DEFAULT_PIN;
  const publicDir = path.join(__dirname, 'public');

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use(express.static(publicDir, { index: false }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const clients = new Set();

  const store = new QuizStore({
    questionDurationMs: options.questionDurationMs,
    graceMs: options.graceMs,
    autoAdvanceDelayMs: options.autoAdvanceDelayMs,
    autoAdvance: options.autoAdvance,
    stateFile:
      options.stateFile === false
        ? null
        : options.stateFile || path.join(__dirname, 'data', 'session-state.json'),
    onChange: () => broadcastState(),
  });

  function getJoinUrl(req) {
    if (store.customJoinBaseUrl) {
      return store.customJoinBaseUrl.replace(/\/+$/, '');
    }
    const reqHost = req?.headers?.host || '';
    const hostWithoutPort = reqHost.split(':')[0].toLowerCase();
    const isLocalHost =
      !hostWithoutPort ||
      hostWithoutPort === 'localhost' ||
      hostWithoutPort === '127.0.0.1' ||
      hostWithoutPort === '::1';

    if (!isLocalHost) {
      const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
        .split(',')[0]
        .trim();
      const proto = forwardedProto || (req.secure ? 'https' : 'http');
      return `${proto}://${reqHost}`;
    }

    const lan = getLanAddresses();
    const activePort = server.address()?.port || port;
    if (lan.length > 0) {
      return `http://${lan[0].address}:${activePort}`;
    }
    if (reqHost) {
      return `http://${reqHost}`;
    }
    return `http://localhost:${activePort}`;
  }

  function broadcastState() {
    const publicState = store.getPublicState(null, { isAudience: false });
    const audienceState = store.getPublicState(null, { isAudience: true });
    const masterState = store.getMasterState();

    for (const client of clients) {
      if (client.ws.readyState !== 1) continue;
      if (client.role === 'master' && client.authenticated) {
        client.ws.send(JSON.stringify({ type: 'master_state', payload: masterState }));
      } else if (client.role === 'participant' && client.participantId) {
        const personalState = store.getPublicState(client.participantId, { isAudience: false });
        client.ws.send(JSON.stringify({ type: 'state', payload: personalState }));
      } else if (client.role === 'stage') {
        client.ws.send(JSON.stringify({ type: 'state', payload: audienceState }));
      } else {
        client.ws.send(JSON.stringify({ type: 'state', payload: publicState }));
      }
    }
  }

  function requireMaster(req, res, next) {
    const providedPin = req.headers['x-master-pin'] || req.query.pin;
    if (providedPin !== masterPin) {
      return res.status(401).json({ error: 'Invalid Quiz Master PIN.' });
    }
    next();
  }

  // Page routes
  app.get('/', (req, res) => {
    res.sendFile(path.join(publicDir, 'play.html'));
  });

  app.get('/play', (req, res) => {
    res.sendFile(path.join(publicDir, 'play.html'));
  });

  app.get('/stage', (req, res) => {
    res.sendFile(path.join(publicDir, 'stage.html'));
  });

  app.get('/questions', (req, res) => {
    res.sendFile(path.join(publicDir, 'questions.html'));
  });

  app.get('/audience', (req, res) => {
    res.sendFile(path.join(publicDir, 'questions.html'));
  });

  app.get('/qr', (req, res) => {
    res.sendFile(path.join(publicDir, 'qr.html'));
  });

  app.get('/master', (req, res) => {
    res.sendFile(path.join(publicDir, 'master.html'));
  });

  // Health check for cloud platforms (Render, Railway, Fly.io)
  app.get('/healthz', (req, res) => {
    res.json({ ok: true });
  });

  // Public Info & QR Code generation (local, works offline)
  app.get('/api/info', (req, res) => {
    const activePort = server.address()?.port || port;
    const lanAddresses = getLanAddresses();
    const recommendedJoinUrl = getJoinUrl(req);
    res.json({
      port: activePort,
      lanAddresses,
      recommendedJoinUrl,
      customJoinBaseUrl: store.customJoinBaseUrl,
      candidateUrls: lanAddresses.map((l) => `http://${l.address}:${activePort}`),
    });
  });

  app.get('/api/qr', async (req, res) => {
    try {
      const targetUrl =
        typeof req.query.url === 'string' && req.query.url.trim()
          ? req.query.url.trim()
          : getJoinUrl(req);

      const svg = await QRCode.toString(targetUrl, {
        type: 'svg',
        margin: 2,
        width: 320,
        color: {
          dark: '#0f172a',
          light: '#ffffff',
        },
      });
      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Cache-Control', 'no-store');
      res.send(svg);
    } catch (err) {
      res.status(500).json({ error: 'Failed to generate QR code.' });
    }
  });

  // Public sanitized state (NEVER exposes answers; leaderboard only sent to audience when Master enables it)
  app.get('/api/state', (req, res) => {
    const participantId = req.headers['x-participant-id'] || req.query.participantId;
    const token = req.headers['x-participant-token'] || req.query.token;
    let verifiedId = null;
    if (participantId && token && store.authenticateParticipant(participantId, token)) {
      verifiedId = participantId;
    }
    const isAudience = req.query.role === 'audience' && !verifiedId;
    res.json(store.getPublicState(verifiedId, { isAudience }));
  });

  // Participant join & submit
  app.post('/api/join', (req, res) => {
    try {
      const { name, teamName } = req.body || {};
      const result = store.joinParticipant(name, teamName);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/answer', (req, res) => {
    try {
      const { participantId, token, questionIndex, answer } = req.body || {};
      const result = store.submitAnswer(participantId, token, questionIndex, answer);
      res.json(result);
    } catch (err) {
      res.status(err.statusCode || 400).json({ error: err.message });
    }
  });

  // Quiz Master endpoints (PIN-protected, contains hidden answers)
  app.post('/api/master/auth', (req, res) => {
    const { pin } = req.body || {};
    if (pin !== masterPin) {
      return res.status(401).json({ error: 'Incorrect PIN.' });
    }
    res.json({ ok: true, state: store.getMasterState() });
  });

  app.get('/api/master/state', requireMaster, (req, res) => {
    res.json(store.getMasterState());
  });

  app.post('/api/master/start', requireMaster, (req, res) => {
    try {
      store.startQuiz();
      res.json({ ok: true, state: store.getMasterState() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/master/next', requireMaster, (req, res) => {
    try {
      store.nextStep();
      res.json({ ok: true, state: store.getMasterState() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/master/finish', requireMaster, (req, res) => {
    store.finishQuiz();
    res.json({ ok: true, state: store.getMasterState() });
  });

  app.post('/api/master/grade', requireMaster, (req, res) => {
    try {
      const { questionIndex, participantId, isCorrect } = req.body || {};
      store.overrideGrade(questionIndex, participantId, isCorrect);
      res.json({ ok: true, state: store.getMasterState() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/master/question', requireMaster, (req, res) => {
    try {
      const { questionIndex, question, answer, accepted } = req.body || {};
      store.updateQuestion(questionIndex, { question, answer, accepted });
      res.json({ ok: true, state: store.getMasterState() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/master/settings', requireMaster, (req, res) => {
    store.setSettings(req.body || {});
    res.json({ ok: true, state: store.getMasterState() });
  });

  app.post('/api/master/audience-leaderboard', requireMaster, (req, res) => {
    store.setAudienceLeaderboard(Boolean(req.body?.show));
    res.json({ ok: true, state: store.getMasterState() });
  });

  app.post('/api/master/audience-answers', requireMaster, (req, res) => {
    store.setAudienceAnswerSheet(Boolean(req.body?.show));
    res.json({ ok: true, state: store.getMasterState() });
  });

  app.post('/api/master/reset', requireMaster, (req, res) => {
    store.resetQuiz();
    res.json({ ok: true, state: store.getMasterState() });
  });

  app.get('/api/master/export', requireMaster, (req, res) => {
    const csv = store.exportCsv();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="kgec-quiz-results.csv"');
    res.send(csv);
  });

  // WebSocket handling
  wss.on('connection', (ws) => {
    const client = {
      ws,
      role: 'public',
      participantId: null,
      authenticated: false,
    };
    clients.add(client);

    ws.send(JSON.stringify({ type: 'state', payload: store.getPublicState() }));

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'hello') {
          if (msg.role === 'master') {
            if (msg.pin === masterPin) {
              client.role = 'master';
              client.authenticated = true;
              ws.send(
                JSON.stringify({ type: 'master_state', payload: store.getMasterState() })
              );
            } else {
              ws.send(JSON.stringify({ type: 'auth_error', error: 'Invalid Quiz Master PIN.' }));
            }
          } else if (msg.role === 'participant' && msg.participantId && msg.token) {
            if (store.authenticateParticipant(msg.participantId, msg.token)) {
              client.role = 'participant';
              client.participantId = msg.participantId;
              ws.send(
                JSON.stringify({
                  type: 'state',
                  payload: store.getPublicState(msg.participantId),
                })
              );
            }
          } else if (msg.role === 'stage') {
            client.role = 'stage';
            ws.send(
              JSON.stringify({
                type: 'state',
                payload: store.getPublicState(null, { isAudience: true }),
              })
            );
          }
        }
      } catch {
        // Ignore malformed WS payloads
      }
    });

    ws.on('close', () => {
      clients.delete(client);
    });
  });

  return { app, server, wss, store, masterPin };
}

if (require.main === module) {
  const port = DEFAULT_PORT;
  const { server, masterPin } = createQuizServer({ port });
  server.listen(port, '0.0.0.0', () => {
    const lan = getLanAddresses();
    const joinUrl =
      lan.length > 0 ? `http://${lan[0].address}:${port}` : `http://localhost:${port}`;
    console.log('\n======================================================');
    console.log('  KGEC LIVE QUIZ ARENA SERVER RUNNING');
    console.log('======================================================');
    console.log(`  1. Audience Questions Screen : http://localhost:${port}/questions`);
    console.log(`  2. QR Code Join Display      : http://localhost:${port}/qr`);
    console.log(`     Mobile Participant URL    : ${joinUrl}`);
    console.log(`  3. Quiz Master Console       : http://localhost:${port}/master`);
    console.log(`  Quiz Master PIN         : ${masterPin}`);
    console.log('======================================================\n');
  });
}

module.exports = { createQuizServer, getLanAddresses };
