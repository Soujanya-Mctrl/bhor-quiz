const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { QUESTIONS } = require('../data/questions');
const { gradeAnswer } = require('./grader');

const QUESTION_DURATION_MS = 30000;
const SUBMISSION_GRACE_MS = 900;
const AUTO_ADVANCE_DELAY_MS = 0;

class QuizStore {
  constructor(options = {}) {
    const sourceQuestions = options.questions || QUESTIONS;
    this.questions = sourceQuestions.map((q) => ({
      ...q,
      accepted: Array.isArray(q.accepted) ? [...q.accepted] : undefined,
      multiParts: Array.isArray(q.multiParts) ? q.multiParts.map((g) => [...g]) : undefined,
    }));
    this.questionDurationMs = options.questionDurationMs || QUESTION_DURATION_MS;
    this.graceMs = options.graceMs ?? SUBMISSION_GRACE_MS;
    this.autoAdvanceDelayMs = options.autoAdvanceDelayMs ?? AUTO_ADVANCE_DELAY_MS;
    this.defaultAutoAdvance = options.autoAdvance ?? true;
    this.stateFile = options.stateFile || null;
    this.onChange = typeof options.onChange === 'function' ? options.onChange : () => {};

    this._questionTimer = null;
    this._advanceTimer = null;

    this._initFreshState();
    if (this.stateFile) {
      this._loadFromDisk();
    }
  }

  _initFreshState() {
    this.phase = 'lobby'; // 'lobby' | 'question_active' | 'question_review' | 'leaderboard'
    this.currentIndex = -1;
    this.questionStartedAt = null;
    this.questionEndsAt = null;
    this.lastClosedQuestion = null;
    this.autoAdvance = this.defaultAutoAdvance;
    this.autoAdvanceAt = null;
    this.showAudienceLeaderboard = false;
    this.showAudienceAnswerSheet = false;
    this.customJoinBaseUrl = '';

    // Map<participantId, { id, token, name, teamName, joinedAt }>
    this.participants = new Map();
    // Map<questionIndex, Map<participantId, { answer, submittedAt, responseTimeMs, autoCorrect, isCorrect, overridden }>>
    this.submissions = new Map();
  }

  _clearTimers() {
    if (this._questionTimer) {
      clearTimeout(this._questionTimer);
      this._questionTimer = null;
    }
    if (this._advanceTimer) {
      clearTimeout(this._advanceTimer);
      this._advanceTimer = null;
    }
  }

  _saveToDisk() {
    if (!this.stateFile) return;
    try {
      const dir = path.dirname(this.stateFile);
      fs.mkdirSync(dir, { recursive: true });
      const snapshot = {
        phase: this.phase,
        currentIndex: this.currentIndex,
        questionStartedAt: this.questionStartedAt,
        questionEndsAt: this.questionEndsAt,
        autoAdvance: this.autoAdvance,
        showAudienceLeaderboard: this.showAudienceLeaderboard,
        showAudienceAnswerSheet: this.showAudienceAnswerSheet,
        customJoinBaseUrl: this.customJoinBaseUrl,
        questions: this.questions,
        participants: Array.from(this.participants.values()),
        submissions: Array.from(this.submissions.entries()).map(([qIdx, map]) => [
          qIdx,
          Array.from(map.entries()),
        ]),
      };
      fs.writeFileSync(this.stateFile, JSON.stringify(snapshot, null, 2), 'utf8');
    } catch (err) {
      console.error('Failed to persist quiz state:', err.message);
    }
  }

  _loadFromDisk() {
    if (!this.stateFile || !fs.existsSync(this.stateFile)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
      if (!raw || typeof raw !== 'object') return;

      this.phase = raw.phase || 'lobby';
      this.currentIndex = Number.isInteger(raw.currentIndex) ? raw.currentIndex : -1;
      this.questionStartedAt = raw.questionStartedAt || null;
      this.questionEndsAt = raw.questionEndsAt || null;
      this.autoAdvance = raw.autoAdvance === undefined ? this.defaultAutoAdvance : Boolean(raw.autoAdvance);
      this.showAudienceLeaderboard = Boolean(raw.showAudienceLeaderboard);
      this.showAudienceAnswerSheet = Boolean(raw.showAudienceAnswerSheet);
      this.customJoinBaseUrl = typeof raw.customJoinBaseUrl === 'string' ? raw.customJoinBaseUrl : '';
      if (Array.isArray(raw.questions) && raw.questions.length === this.questions.length) {
        this.questions = raw.questions;
      }

      this.participants = new Map();
      for (const p of raw.participants || []) {
        if (p && p.id) this.participants.set(p.id, p);
      }

      this.submissions = new Map();
      for (const [qIdx, entries] of raw.submissions || []) {
        this.submissions.set(Number(qIdx), new Map(entries));
      }

      // If server restarted mid-question, resume remaining time or close if expired
      if (this.phase === 'question_active' && this.questionEndsAt) {
        const remaining = this.questionEndsAt - Date.now();
        if (remaining <= 0) {
          this.phase = 'question_review';
          this.autoAdvanceAt = null;
        } else {
          this._scheduleQuestionClose(remaining);
        }
      }
    } catch (err) {
      console.error('Failed to load persisted quiz state:', err.message);
    }
  }

  _emit() {
    this._saveToDisk();
    this.onChange();
  }

  joinParticipant(nameRaw, teamNameRaw) {
    const name = String(nameRaw || '').trim().slice(0, 60);
    const teamName = String(teamNameRaw || '').trim().slice(0, 60);

    if (!name) {
      throw new Error('Participant name is required.');
    }
    if (!teamName) {
      throw new Error('Team name is required.');
    }

    // Check if same name + teamName already exists (case-insensitive) to support clean rejoin
    const normKey = `${name.toLowerCase()}::${teamName.toLowerCase()}`;
    for (const existing of this.participants.values()) {
      const existingKey = `${existing.name.toLowerCase()}::${existing.teamName.toLowerCase()}`;
      if (existingKey === normKey) {
        return {
          participantId: existing.id,
          token: existing.token,
          name: existing.name,
          teamName: existing.teamName,
          rejoined: true,
        };
      }
    }

    const id = crypto.randomUUID();
    const token = crypto.randomBytes(16).toString('hex');
    const record = {
      id,
      token,
      name,
      teamName,
      joinedAt: Date.now(),
    };

    this.participants.set(id, record);
    this._emit();

    return {
      participantId: id,
      token,
      name,
      teamName,
      rejoined: false,
    };
  }

  authenticateParticipant(participantId, token) {
    const p = this.participants.get(participantId);
    if (!p || !token || p.token !== token) return null;
    return p;
  }

  startQuiz() {
    if (this.phase !== 'lobby') {
      throw new Error('Quiz has already started. Reset session to start over.');
    }
    this._activateQuestion(0);
  }

  _activateQuestion(index) {
    this._clearTimers();
    if (index < 0 || index >= this.questions.length) {
      this.finishQuiz();
      return;
    }

    const now = Date.now();
    this.phase = 'question_active';
    this.currentIndex = index;
    this.questionStartedAt = now;
    this.questionEndsAt = now + this.questionDurationMs;
    this.autoAdvanceAt = null;

    if (!this.submissions.has(index)) {
      this.submissions.set(index, new Map());
    }

    this._scheduleQuestionClose(this.questionDurationMs);
    this._emit();
  }

  _scheduleQuestionClose(delayMs) {
    if (this._questionTimer) clearTimeout(this._questionTimer);
    this._questionTimer = setTimeout(() => {
      this.closeCurrentQuestion();
    }, Math.max(0, delayMs));
  }

  closeCurrentQuestion() {
    if (this.phase !== 'question_active') return;
    this._clearTimers();
    this.lastClosedQuestion = {
      index: this.currentIndex,
      startedAt: this.questionStartedAt,
      endedAt: Date.now(),
    };

    if (this.autoAdvance) {
      if (this.autoAdvanceDelayMs <= 0) {
        const nextIdx = this.currentIndex + 1;
        if (nextIdx >= this.questions.length) {
          this.finishQuiz();
        } else {
          this._activateQuestion(nextIdx);
        }
        return;
      }
      this.phase = 'question_review';
      this.autoAdvanceAt = Date.now() + this.autoAdvanceDelayMs;
      this._advanceTimer = setTimeout(() => {
        this.nextStep();
      }, this.autoAdvanceDelayMs);
    } else {
      this.phase = 'question_review';
      this.autoAdvanceAt = null;
    }

    this._emit();
  }

  nextStep() {
    if (this.phase === 'lobby') {
      this.startQuiz();
      return;
    }
    if (this.phase === 'question_active') {
      this.closeCurrentQuestion();
      return;
    }
    if (this.phase === 'question_review') {
      const nextIdx = this.currentIndex + 1;
      if (nextIdx >= this.questions.length) {
        this.finishQuiz();
      } else {
        this._activateQuestion(nextIdx);
      }
    }
  }

  finishQuiz() {
    this._clearTimers();
    this.phase = 'leaderboard';
    this.autoAdvanceAt = null;
    this._emit();
  }

  resetQuiz() {
    this._clearTimers();
    const keepCustomUrl = this.customJoinBaseUrl;
    const keepAutoAdvance = this.autoAdvance;
    this._initFreshState();
    this.customJoinBaseUrl = keepCustomUrl;
    this.autoAdvance = keepAutoAdvance;
    this._emit();
  }

  setSettings({ autoAdvance, customJoinBaseUrl }) {
    if (typeof autoAdvance === 'boolean') {
      this.autoAdvance = autoAdvance;
      if (this.phase === 'question_review') {
        if (this._advanceTimer) {
          clearTimeout(this._advanceTimer);
          this._advanceTimer = null;
        }
        if (this.autoAdvance) {
          this.autoAdvanceAt = Date.now() + this.autoAdvanceDelayMs;
          this._advanceTimer = setTimeout(() => this.nextStep(), this.autoAdvanceDelayMs);
        } else {
          this.autoAdvanceAt = null;
        }
      }
    }
    if (typeof customJoinBaseUrl === 'string') {
      this.customJoinBaseUrl = customJoinBaseUrl.trim();
    }
    this._emit();
  }

  setAudienceLeaderboard(show) {
    this.showAudienceLeaderboard = Boolean(show);
    if (this.showAudienceLeaderboard) {
      this.showAudienceAnswerSheet = false;
    }
    this._emit();
  }

  setAudienceAnswerSheet(show) {
    this.showAudienceAnswerSheet = Boolean(show);
    if (this.showAudienceAnswerSheet) {
      this.showAudienceLeaderboard = false;
    }
    this._emit();
  }

  submitAnswer(participantId, token, questionIndex, rawAnswer) {
    const participant = this.authenticateParticipant(participantId, token);
    if (!participant) {
      const err = new Error('Invalid participant session. Please rejoin.');
      err.statusCode = 401;
      throw err;
    }

    const qIdx = Number(questionIndex);
    const now = Date.now();

    const isCurrentActive =
      this.phase === 'question_active' && Number.isInteger(qIdx) && qIdx === this.currentIndex;

    const isCurrentReviewGrace =
      this.phase === 'question_review' &&
      Number.isInteger(qIdx) &&
      qIdx === this.currentIndex &&
      this.questionEndsAt &&
      now <= this.questionEndsAt + this.graceMs;

    const isPreviousGrace =
      this.lastClosedQuestion &&
      Number.isInteger(qIdx) &&
      qIdx === this.lastClosedQuestion.index &&
      now <= this.lastClosedQuestion.endedAt + this.graceMs;

    if (!isCurrentActive && !isCurrentReviewGrace && !isPreviousGrace) {
      const err = new Error('Time is up for this question.');
      err.statusCode = 409;
      throw err;
    }

    const answer = String(rawAnswer || '').trim().slice(0, 200);
    if (!answer) {
      const err = new Error('Please enter an answer before submitting.');
      err.statusCode = 400;
      throw err;
    }

    const question = this.questions[qIdx];
    const refStartedAt =
      isPreviousGrace && this.lastClosedQuestion
        ? this.lastClosedQuestion.startedAt
        : this.questionStartedAt;
    const responseTimeMs = Math.min(
      this.questionDurationMs,
      Math.max(1, now - (refStartedAt || now))
    );

    const qMap = this.submissions.get(qIdx) || new Map();
    const existing = qMap.get(participantId);
    const autoCorrect = gradeAnswer(question, answer);

    // If Quiz Master hasn't manually overridden yet, use autoCorrect
    const isCorrect = existing && existing.overridden ? existing.isCorrect : autoCorrect;

    qMap.set(participantId, {
      answer,
      submittedAt: now,
      responseTimeMs,
      autoCorrect,
      isCorrect,
      overridden: existing ? existing.overridden : false,
    });
    this.submissions.set(qIdx, qMap);
    this._emit();

    return {
      accepted: true,
      questionIndex: qIdx,
      submittedAt: now,
      answerPreview: answer,
    };
  }

  overrideGrade(questionIndex, participantId, isCorrect) {
    const qIdx = Number(questionIndex);
    if (!Number.isInteger(qIdx) || qIdx < 0 || qIdx >= this.questions.length) {
      throw new Error('Invalid question index.');
    }
    if (!this.participants.has(participantId)) {
      throw new Error('Participant not found.');
    }

    let qMap = this.submissions.get(qIdx);
    if (!qMap) {
      qMap = new Map();
      this.submissions.set(qIdx, qMap);
    }

    const existing = qMap.get(participantId) || {
      answer: '(No submission)',
      submittedAt: Date.now(),
      responseTimeMs: this.questionDurationMs,
      autoCorrect: false,
      isCorrect: false,
      overridden: false,
    };

    qMap.set(participantId, {
      ...existing,
      isCorrect: Boolean(isCorrect),
      overridden: true,
    });
    this._emit();
  }

  updateQuestion(questionIndex, { question, answer, accepted } = {}) {
    const qIdx = Number(questionIndex);
    if (!Number.isInteger(qIdx) || qIdx < 0 || qIdx >= this.questions.length) {
      throw new Error('Invalid question index.');
    }
    const target = this.questions[qIdx];
    if (typeof question === 'string' && question.trim()) {
      target.question = question.trim();
    }
    if (typeof answer === 'string' && answer.trim()) {
      target.answer = answer.trim();
    }
    if (Array.isArray(accepted)) {
      target.accepted = accepted.map((s) => String(s).trim()).filter(Boolean);
    } else if (typeof accepted === 'string') {
      target.accepted = accepted
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }

    // Re-run automatic string matching for non-overridden submissions on this question
    const qMap = this.submissions.get(qIdx);
    if (qMap) {
      for (const [pid, sub] of qMap.entries()) {
        const autoCorrect = gradeAnswer(target, sub.answer);
        qMap.set(pid, {
          ...sub,
          autoCorrect,
          isCorrect: sub.overridden ? sub.isCorrect : autoCorrect,
        });
      }
    }
    this._emit();
  }

  computeLeaderboard() {
    const entries = [];
    for (const p of this.participants.values()) {
      let correctCount = 0;
      let answeredCount = 0;
      let totalResponseTimeMs = 0;

      for (let i = 0; i < this.questions.length; i++) {
        const sub = this.submissions.get(i)?.get(p.id);
        if (sub) {
          answeredCount++;
          if (sub.isCorrect) {
            correctCount++;
            totalResponseTimeMs += sub.responseTimeMs;
          }
        }
      }

      entries.push({
        id: p.id,
        name: p.name,
        teamName: p.teamName,
        joinedAt: p.joinedAt,
        correctCount,
        score: correctCount * 10,
        answeredCount,
        totalQuestions: this.questions.length,
        totalResponseTimeMs,
      });
    }

    entries.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.totalResponseTimeMs !== b.totalResponseTimeMs) {
        return a.totalResponseTimeMs - b.totalResponseTimeMs;
      }
      return a.joinedAt - b.joinedAt;
    });

    const top = entries[0] || null;
    return entries.map((entry, idx) => {
      const isWinner =
        Boolean(top) &&
        top.score > 0 &&
        entry.score === top.score &&
        entry.totalResponseTimeMs === top.totalResponseTimeMs;
      return {
        rank: idx + 1,
        ...entry,
        isWinner: top ? (top.score > 0 ? isWinner : idx === 0) : false,
      };
    });
  }

  getPublicState(participantId = null, options = {}) {
    const isAudience = Boolean(options.isAudience) && !participantId;
    const currentQ =
      this.currentIndex >= 0 && this.currentIndex < this.questions.length
        ? this.questions[this.currentIndex]
        : null;
    const currentSubMap =
      this.currentIndex >= 0 ? this.submissions.get(this.currentIndex) : null;

    const participantsList = Array.from(this.participants.values()).map((p) => ({
      id: p.id,
      name: p.name,
      teamName: p.teamName,
      hasAnsweredCurrent: Boolean(currentSubMap && currentSubMap.has(p.id)),
    }));

    const base = {
      phase: this.phase,
      currentIndex: this.currentIndex,
      totalQuestions: this.questions.length,
      questionDurationMs: this.questionDurationMs,
      serverTime: Date.now(),
      questionStartedAt: this.questionStartedAt,
      questionEndsAt: this.questionEndsAt,
      autoAdvance: this.autoAdvance,
      autoAdvanceAt: this.autoAdvanceAt,
      customJoinBaseUrl: this.customJoinBaseUrl,
      currentQuestion: currentQ
        ? {
            id: currentQ.id,
            number: this.currentIndex + 1,
            text: currentQ.question,
          }
        : null,
      answeredCount: currentSubMap ? currentSubMap.size : 0,
      participantCount: this.participants.size,
      participants: participantsList,
    };

    if (isAudience && this.showAudienceLeaderboard) {
      base.showAudienceLeaderboard = true;
      base.leaderboard = this.computeLeaderboard();
    }

    if (isAudience && this.showAudienceAnswerSheet) {
      base.showAudienceAnswerSheet = true;
      base.answerSheet = this.questions.map((q) => ({
        id: q.id,
        question: q.question,
        answer: q.answer,
      }));
    }

    if (participantId) {
      const p = this.participants.get(participantId);
      const mySub =
        p && currentSubMap ? currentSubMap.get(participantId) || null : null;
      base.me = p
        ? {
            id: p.id,
            name: p.name,
            teamName: p.teamName,
            mySubmission: mySub
              ? {
                  answerPreview: mySub.answer,
                  submittedAt: mySub.submittedAt,
                }
              : null,
          }
        : null;
    }

    return base;
  }

  getMasterState() {
    const pub = this.getPublicState();
    const currentQ =
      this.currentIndex >= 0 && this.currentIndex < this.questions.length
        ? this.questions[this.currentIndex]
        : null;
    const currentSubMap =
      this.currentIndex >= 0 ? this.submissions.get(this.currentIndex) : null;

    const currentSubmissions = Array.from(this.participants.values()).map((p) => {
      const sub = currentSubMap ? currentSubMap.get(p.id) : null;
      return {
        participantId: p.id,
        name: p.name,
        teamName: p.teamName,
        submitted: Boolean(sub),
        answer: sub ? sub.answer : null,
        submittedAt: sub ? sub.submittedAt : null,
        responseTimeMs: sub ? sub.responseTimeMs : null,
        autoCorrect: sub ? sub.autoCorrect : false,
        isCorrect: sub ? sub.isCorrect : false,
        overridden: sub ? sub.overridden : false,
      };
    });

    return {
      ...pub,
      showAudienceLeaderboard: this.showAudienceLeaderboard,
      showAudienceAnswerSheet: this.showAudienceAnswerSheet,
      officialAnswer: currentQ ? currentQ.answer : null,
      currentSubmissions,
      leaderboardPreview: this.computeLeaderboard(),
      questionsOverview: this.questions.map((q, idx) => {
        const subMap = this.submissions.get(idx);
        const submissions = Array.from(this.participants.values()).map((p) => {
          const sub = subMap ? subMap.get(p.id) : null;
          return {
            participantId: p.id,
            name: p.name,
            teamName: p.teamName,
            submitted: Boolean(sub),
            answer: sub ? sub.answer : null,
            submittedAt: sub ? sub.submittedAt : null,
            responseTimeMs: sub ? sub.responseTimeMs : null,
            autoCorrect: sub ? sub.autoCorrect : false,
            isCorrect: sub ? sub.isCorrect : false,
            overridden: sub ? sub.overridden : false,
          };
        });
        return {
          index: idx,
          id: q.id,
          question: q.question,
          answer: q.answer,
          accepted: q.accepted || [],
          submissionCount: subMap ? subMap.size : 0,
          submissions,
        };
      }),
    };
  }

  exportCsv() {
    const board = this.computeLeaderboard();
    const header = [
      'Rank',
      'Team Name',
      'Participant Name',
      'Score',
      'Correct Answers',
      'Total Questions',
      'Correct Response Time (ms)',
      ...this.questions.map((q) => `Q${q.id} Answer`),
      ...this.questions.map((q) => `Q${q.id} Correct`),
    ];

    const escapeCsv = (val) => {
      const str = String(val ?? '');
      if (/[",\n\r]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const rows = board.map((entry) => {
      const ansCols = this.questions.map((_, idx) => {
        const sub = this.submissions.get(idx)?.get(entry.id);
        return sub ? sub.answer : '';
      });
      const gradeCols = this.questions.map((_, idx) => {
        const sub = this.submissions.get(idx)?.get(entry.id);
        return sub ? (sub.isCorrect ? 'YES' : 'NO') : 'NO';
      });
      return [
        entry.rank,
        entry.teamName,
        entry.name,
        entry.score,
        entry.correctCount,
        entry.totalQuestions,
        entry.totalResponseTimeMs,
        ...ansCols,
        ...gradeCols,
      ]
        .map(escapeCsv)
        .join(',');
    });

    return [header.map(escapeCsv).join(','), ...rows].join('\n');
  }
}

module.exports = {
  QuizStore,
  QUESTION_DURATION_MS,
  SUBMISSION_GRACE_MS,
  AUTO_ADVANCE_DELAY_MS,
};
