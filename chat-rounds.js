// One ledger per character. Store compact generation identifiers only. Do not
// stamp messages or rebuild the live branch graph while reading old files.
function timestamp(value) {
  if (value == null || value === '') return '';
  // Date.parse(Date) drops milliseconds in the live event. The same date
  // becomes an ISO string after a save, so conversion must agree exactly.
  const ms = typeof value === 'number' ? value :
    typeof value?.getTime === 'function' ? value.getTime() : Date.parse(value);
  return Number.isFinite(ms) ? ms.toString(36) : '';
}

// Old exports may have neither generation dates nor ISO send dates. This
// fallback distinguishes undated variants without retaining their contents.
function legacyId(parts) {
  const s = JSON.stringify(parts);
  let a = 5381, b = 13;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 33);
    b = Math.imul(b ^ c, 65599);
  }
  return 'l' + (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36);
}

function isDialogue(m) {
  return m && (!m.is_system || m.extra?.bbs_hidden === true) &&
    !m.extra?.bbs_internal_notice &&
    !(m.name === '柏宝书' && String(m.mes || '').includes('【柏宝书】本次生成已拦截')) &&
    !['narrator', 'comment', 'tool', 'tool_call'].includes(m.extra?.type);
}

function validReply(text, extra) {
  return typeof text === 'string' && text.trim() && text.trim() !== '...' &&
    !extra?.error && !extra?.is_error && !extra?.bbs_internal_notice &&
    extra?.api !== 'manual' && !extra?.tool_invocations?.length;
}

// The non-streaming host emits MESSAGE_RECEIVED before updating swipe_info.
// Always take the selected variant's dates and text from the message itself.
function replyKey(user, m, slot, active, index, familySlot) {
  const version = active ? m : m.swipe_info?.[slot];
  const text = active ? m.mes : m.swipes?.[slot];
  if (!validReply(text, version?.extra)) return '';
  const started = timestamp(version?.gen_started);
  // All candidates from a single generation share its start time. A fresh
  // reroll gets a different time even when it produces exactly the same text.
  if (started) return 'g' + started;
  const sent = timestamp(version?.send_date);
  // Some imports stamp an entire conversation in the same millisecond.
  if (sent) return 's' + sent + '-' + (timestamp(user.send_date) || '') + '-' + index.toString(36);
  return legacyId([user.send_date || user.mes, index, version?.send_date || text, familySlot ?? slot]);
}

export function roundKeys(messages, parked = [], onlyIndex = null) {
  const result = new Set();
  if (!Array.isArray(messages)) return result;
  const scanBranches = onlyIndex === null && Array.isArray(parked) && parked.length > 0;
  const after = new Map([[null, null]]);
  function visit(m, user, index, familySlot) {
    if (!isDialogue(m)) return user;
    if (m.is_user) return (String(m.mes || '').trim() || m.extra?.media?.length || m.extra?.file) ? m : null;
    if (!user) return null; // greeting, additional narration or a continuation
    const slots = Math.max(1, Array.isArray(m.swipes) ? m.swipes.length : 0);
    // During overswipe the host points one slot past the end, temporarily
    // leaving the previous text in mes with its generation dates removed.
    const current = Number.isInteger(m.swipe_id) && m.swipe_id >= 0 ? m.swipe_id : 0;
    let answered = false;
    for (let slot = 0; slot < slots; slot++) {
      if (onlyIndex !== null && slot !== current) continue;
      const key = replyKey(user, m, slot, slot === current, index, familySlot);
      if (key) {
        if (onlyIndex === null || onlyIndex === index) result.add(key);
        answered = true;
      }
    }
    return answered ? null : user;
  }
  let user = null;
  for (let i = 0; i < messages.length; i++) {
    if (onlyIndex !== null && i > onlyIndex) break;
    const m = messages[i];
    user = visit(m, user, i);
    if (scanBranches && Array.isArray(m?.lanjiuBranchVersions)) {
      for (const stamp of m.lanjiuBranchVersions) if (stamp?.id) after.set(stamp.id, user);
    }
  }
  if (!scanBranches) return result;
  // A native swipe can also be parked. Only visit each node once, following
  // its own parent (not the previous entry in the flat parked array).
  const children = new Map();
  for (const node of parked) {
    if (!node?.id || after.has(node.id)) continue;
    const parent = node.parentId ?? null;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(node);
  }
  for (const [parent, pending] of after) {
    for (const node of children.get(parent) || []) {
      if (after.has(node.id)) continue;
      // branchRecord collapses the selected swipe into a one-item array.
      const slot = Array.isArray(node.family) ? node.family.indexOf(node.id) : -1;
      after.set(node.id, visit(node.message, pending, node.index ?? 0, slot < 0 ? undefined : slot));
    }
  }
  return result;
}

export function mergeRounds(previous, keys, ignore = false) {
  const known = new Set(Array.isArray(previous?.replyIds) ? previous.replyIds : []);
  const skipped = new Set(Array.isArray(previous?.skippedIds) ? previous.skippedIds : []);
  const before = known.size + skipped.size;
  for (const id of keys) {
    if (known.has(id) || skipped.has(id)) continue;
    (ignore ? skipped : known).add(id);
  }
  if (Array.isArray(previous?.replyIds) && before === known.size + skipped.size) return previous;
  return { chats:previous?.chats, replyIds:[...known], skippedIds:[...skipped], rounds:known.size };
}
