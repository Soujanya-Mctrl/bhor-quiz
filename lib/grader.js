/**
 * Smart answer grading engine for open-ended KGEC quiz answers.
 * Combines normalization, alias matching, multi-part checks, and bounded typo tolerance.
 * Quiz Master always retains final manual override in the console.
 */

function normalizeText(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[—–\-_/.,:;!?'"()[\]{}&+]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripLeadingArticle(text) {
  return text.replace(/^(the|a|an)\s+/, '').trim();
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[a.length][b.length];
}

function similarity(a, b) {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(a, b) / maxLen;
}

function gradeMultiPart(normInput, multiParts) {
  if (!normInput) return false;
  return multiParts.every((group) =>
    group.some((alias) => {
      const normAlias = normalizeText(alias);
      const pattern = new RegExp(`(^|\\s)${normAlias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`);
      return pattern.test(normInput);
    })
  );
}

function gradeAnswer(question, rawAnswer) {
  const normInput = normalizeText(rawAnswer);
  if (!normInput) return false;

  if (question.exactNumeric) {
    const digits = normInput.match(/\d+/g);
    if (digits && digits.length === 1 && digits[0] === question.exactNumeric) {
      return true;
    }
    // Check non-numeric accepted words like "fourteen" without fuzzy-matching wrong numbers
    return (question.accepted || []).some((acc) => normalizeText(acc) === normInput);
  }

  if (question.multiParts) {
    return gradeMultiPart(normInput, question.multiParts);
  }

  const strippedInput = stripLeadingArticle(normInput);
  const candidates = [question.answer, ...(question.accepted || [])];

  for (const candidate of candidates) {
    const normCand = normalizeText(candidate);
    const strippedCand = stripLeadingArticle(normCand);

    if (normInput === normCand || strippedInput === strippedCand) {
      return true;
    }

    // Allow minor spelling errors on longer text answers (>= 5 chars)
    if (strippedCand.length >= 5 && strippedInput.length >= 4) {
      if (similarity(strippedInput, strippedCand) >= 0.82) {
        return true;
      }
    }
  }

  return false;
}

module.exports = {
  normalizeText,
  levenshtein,
  similarity,
  gradeAnswer,
};
