/**
 * AI OFFICE — line diff
 * -----------------------------------------------------------------------------
 * Pure, dependency-free line comparison used by the GitHub file → PR workflow.
 *   · diffLines(before, after) → [{ type: ' ' | '+' | '-', text, a, b }]
 *   · diffStats(result)        → { added, removed, same, changed }
 *   · toUnifiedText(result)    → copyable unified diff text
 * No DOM, no network, no storage: easy to verify on its own.
 */

/** Normalize line endings and split into lines (a trailing newline yields ''). */
export function splitLines(text) {
  return String(text === null || text === undefined ? '' : text)
    .replace(/\r\n?/g, '\n')
    .split('\n');
}

/* Longest-common-subsequence over two line arrays. */
function lcsOps(a, b) {
  const n = a.length;
  const m = b.length;
  if (!n && !m) return [];
  if (!n) return b.map((text) => ({ type: '+', text }));
  if (!m) return a.map((text) => ({ type: '-', text }));

  // Guard the O(n·m) table: for a huge replaced block, keep it honest but linear.
  if (n * m > 2000000) {
    const out = a.map((text) => ({ type: '-', text }));
    return out.concat(b.map((text) => ({ type: '+', text })));
  }

  const dp = new Array(n + 1);
  for (let i = 0; i <= n; i += 1) dp[i] = new Int32Array(m + 1);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ type: ' ', text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: '-', text: a[i] });
      i += 1;
    } else {
      out.push({ type: '+', text: b[j] });
      j += 1;
    }
  }
  while (i < n) {
    out.push({ type: '-', text: a[i] });
    i += 1;
  }
  while (j < m) {
    out.push({ type: '+', text: b[j] });
    j += 1;
  }
  return out;
}

/**
 * Compare two texts line by line.
 * Each entry: type (' ' kept, '+' added, '-' removed), text, a (old line no), b (new line no).
 */
export function diffLines(before, after) {
  const a = splitLines(before);
  const b = splitLines(after);

  // Trim the common head/tail first so the LCS table stays small for big files.
  let start = 0;
  const min = Math.min(a.length, b.length);
  while (start < min && a[start] === b[start]) start += 1;

  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }

  const lines = [];
  for (let i = 0; i < start; i += 1) lines.push({ type: ' ', text: a[i], a: i + 1, b: i + 1 });

  const ops = lcsOps(a.slice(start, endA), b.slice(start, endB));
  let oldNo = start;
  let newNo = start;
  ops.forEach((op) => {
    if (op.type === ' ') {
      lines.push({ type: ' ', text: op.text, a: oldNo + 1, b: newNo + 1 });
      oldNo += 1;
      newNo += 1;
    } else if (op.type === '-') {
      lines.push({ type: '-', text: op.text, a: oldNo + 1, b: null });
      oldNo += 1;
    } else {
      lines.push({ type: '+', text: op.text, a: null, b: newNo + 1 });
      newNo += 1;
    }
  });

  for (let i = endA; i < a.length; i += 1) {
    lines.push({ type: ' ', text: a[i], a: i + 1, b: b.length - (a.length - (i + 1)) });
  }

  return { lines, before: a, after: b };
}

/** '+N / -M' summary (same = number of unchanged lines). */
export function diffStats(result) {
  const lines = result && Array.isArray(result.lines) ? result.lines : [];
  let added = 0;
  let removed = 0;
  let same = 0;
  lines.forEach((l) => {
    if (l.type === '+') added += 1;
    else if (l.type === '-') removed += 1;
    else same += 1;
  });
  return { added, removed, same, changed: added + removed > 0 };
}

/** One-line label such as '+4 / -2'. */
export function diffSummary(result) {
  const s = diffStats(result);
  return `+${s.added} / -${s.removed}`;
}

/** Unified diff text (whole file, no hunk slicing) for clipboard / PR body. */
export function toUnifiedText(result, { path = 'file' } = {}) {
  const lines = result && Array.isArray(result.lines) ? result.lines : [];
  const head = [`--- a/${path}`, `+++ b/${path}`];
  const body = lines.map((l) => `${l.type}${l.text}`);
  return head.concat(body).join('\n');
}
