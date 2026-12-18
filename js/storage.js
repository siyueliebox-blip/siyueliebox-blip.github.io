// storage.js — State persistence, ChatGPT corpus incremental import, iCloud backup/sync merge
(function () {
  const STORE_KEY = 'lexicon_lab_state_v1';

  function todayStr() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function defaultReview(rev) {
    return {
      state: (rev && rev.state) || 'new',            // new | recognized | recalled | transferred
      due_date: (rev && rev.due_date) || null,        // YYYY-MM-DD
      last_review: (rev && rev.last_review) || null,  // ISO timestamp or YYYY-MM-DD
      review_count: (rev && rev.review_count) || 0,
      streak: (rev && rev.streak) || 0,
      lapses: (rev && rev.lapses) || 0,
      interval: (rev && rev.interval) || 0,           // days
      ease: (rev && rev.ease) || 2.5,
      dimensions_passed: (rev && rev.dimensions_passed) || [], // ['choice', 'assemble', 'cloze', 'recall']
      starred: Boolean(rev && rev.starred),
      user_note: (rev && rev.user_note) || ''
    };
  }

  function classifyCategory(card) {
    if (card.subtype === 'word' || (card.tags && card.tags.includes('重点单词'))) return 'word';
    if (card.type === 'sentence' || (card.dictation && card.dictation.mode === 'cloze')) return 'sentence';
    return 'phrase'; // includes chunk & correction phrases
  }

  function normalizeCard(card) {
    return {
      ...card,
      category: classifyCategory(card),
      review: defaultReview(card.review)
    };
  }

  function createInitialState() {
    const base = JSON.parse(JSON.stringify(window.DEFAULT_CORPUS));
    base.cards = (base.cards || []).map(normalizeCard);
    return {
      version: 1,
      updated_at: new Date().toISOString(),
      corpus: base,
      glossary: JSON.parse(JSON.stringify(window.DEFAULT_GLOSSARY || {})),
      settings: {
        dailyNewLimit: (base.review_policy && base.review_policy.initial_daily_new) || 8,
        drillIntensity: 'standard',   // standard (3-pass) | fast (2-pass) | single (1-pass)
        ttsAccent: 'en-US',           // en-US | en-GB
        ttsRate: 0.92,
        showGlossary: true,
        theme: 'system',              // system | light | dark
        prioritizePhrases: true
      },
      activity: {
        // 'YYYY-MM-DD': { reviewed: 0, learned: 0, correct: 0, wrong: 0, passes: 0 }
      },
      importHistory: [
        {
          date: base.date || todayStr(),
          title: `${base.title || '个人英语表达语料库'} (内置第01册)`,
          addedCards: base.cards.length,
          updatedCards: 0
        }
      ]
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) {
        const init = createInitialState();
        saveState(init);
        return init;
      }
      const parsed = JSON.parse(raw);
      if (!parsed.corpus || !Array.isArray(parsed.corpus.cards)) {
        const init = createInitialState();
        saveState(init);
        return init;
      }
      // Ensure defaults for any newly added fields
      parsed.corpus.cards = parsed.corpus.cards.map(normalizeCard);
      parsed.glossary = { ...(window.DEFAULT_GLOSSARY || {}), ...(parsed.glossary || {}) };
      parsed.settings = { ...createInitialState().settings, ...(parsed.settings || {}) };
      parsed.activity = parsed.activity || {};
      parsed.importHistory = parsed.importHistory || [];
      return parsed;
    } catch (e) {
      console.error('Failed to load state:', e);
      return createInitialState();
    }
  }

  function saveState(state) {
    state.updated_at = new Date().toISOString();
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch (e) {
      console.error('Failed to save state:', e);
    }
  }

  function recordActivity(state, delta) {
    const key = todayStr();
    if (!state.activity[key]) {
      state.activity[key] = { reviewed: 0, learned: 0, correct: 0, wrong: 0, passes: 0 };
    }
    const day = state.activity[key];
    day.reviewed += delta.reviewed || 0;
    day.learned += delta.learned || 0;
    day.correct += delta.correct || 0;
    day.wrong += delta.wrong || 0;
    day.passes += delta.passes || 0;
  }

  function getStreakDays(state) {
    const keys = Object.keys(state.activity || {}).filter(
      (k) => (state.activity[k].reviewed || 0) + (state.activity[k].passes || 0) > 0
    );
    if (!keys.length) return 0;
    const set = new Set(keys);
    let streak = 0;
    const d = new Date();
    // If today has no activity yet, check starting from yesterday
    if (!set.has(todayStr())) {
      d.setDate(d.getDate() - 1);
    }
    while (true) {
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      if (set.has(k)) {
        streak++;
        d.setDate(d.getDate() - 1);
      } else {
        break;
      }
    }
    return streak;
  }

  // Merge ChatGPT's updated 个人英语表达语料库_v*.json OR a full app backup JSON
  function mergeImportedJSON(state, rawObj) {
    // Case 1: Full App Backup (contains .corpus and .activity)
    if (rawObj && rawObj.corpus && Array.isArray(rawObj.corpus.cards) && rawObj.activity) {
      return mergeFullBackup(state, rawObj);
    }
    // Case 2: ChatGPT Corpus JSON (contains .cards array)
    if (rawObj && Array.isArray(rawObj.cards)) {
      return mergeChatGPTCorpus(state, rawObj);
    }
    throw new Error('未识别的 JSON 格式：需要包含 cards 数组（ChatGPT 语料库 JSON）或本软件完整备份文件。');
  }

  function mergeChatGPTCorpus(state, incoming) {
    const existingMap = new Map(state.corpus.cards.map((c) => [c.id, c]));
    let addedCards = 0;
    let updatedCards = 0;

    for (const incCard of incoming.cards) {
      if (!incCard.id) continue;
      const old = existingMap.get(incCard.id);
      if (old) {
        // Preserve local review state (ID & review state invariant!)
        const merged = normalizeCard({
          ...old,
          ...incCard,
          review: old.review
        });
        existingMap.set(incCard.id, merged);
        updatedCards++;
      } else {
        existingMap.set(incCard.id, normalizeCard(incCard));
        addedCards++;
      }
    }

    state.corpus.cards = Array.from(existingMap.values());

    // Merge exercises by id
    if (Array.isArray(incoming.exercises)) {
      const exMap = new Map((state.corpus.exercises || []).map((e) => [e.id, e]));
      for (const ex of incoming.exercises) {
        if (ex.id) exMap.set(ex.id, ex);
      }
      state.corpus.exercises = Array.from(exMap.values());
    }

    // Merge units by id
    if (Array.isArray(incoming.units)) {
      const uMap = new Map((state.corpus.units || []).map((u) => [u.id, u]));
      for (const u of incoming.units) {
        if (u.id) uMap.set(u.id, u);
      }
      state.corpus.units = Array.from(uMap.values());
    }

    if (incoming.diagnostic_patterns) state.corpus.diagnostic_patterns = incoming.diagnostic_patterns;
    if (incoming.score_rubric) state.corpus.score_rubric = incoming.score_rubric;
    if (incoming.date) state.corpus.date = incoming.date;
    if (incoming.scope) state.corpus.scope = incoming.scope;
    if (incoming.glossary && typeof incoming.glossary === 'object') {
      state.glossary = { ...state.glossary, ...incoming.glossary };
    }

    state.importHistory.unshift({
      date: todayStr(),
      title: `${incoming.title || 'ChatGPT 语料更新'} (${incoming.date || todayStr()})`,
      addedCards,
      updatedCards
    });

    saveState(state);
    return { kind: 'corpus', addedCards, updatedCards, totalCards: state.corpus.cards.length };
  }

  function mergeFullBackup(state, backup) {
    // First merge corpus content
    const existingMap = new Map(state.corpus.cards.map((c) => [c.id, c]));
    let addedCards = 0;
    let syncedProgress = 0;

    for (const bCard of backup.corpus.cards) {
      if (!bCard.id) continue;
      const local = existingMap.get(bCard.id);
      if (!local) {
        existingMap.set(bCard.id, normalizeCard(bCard));
        addedCards++;
      } else {
        // Keep whichever card has newer last_review (or higher review_count)
        const localTime = local.review && local.review.last_review ? new Date(local.review.last_review).getTime() : 0;
        const bTime = bCard.review && bCard.review.last_review ? new Date(bCard.review.last_review).getTime() : 0;
        const chooseBackup = bTime > localTime || (bTime === localTime && (bCard.review?.review_count || 0) > (local.review?.review_count || 0));
        existingMap.set(bCard.id, normalizeCard({
          ...local,
          ...bCard,
          review: chooseBackup ? defaultReview(bCard.review) : local.review
        }));
        if (chooseBackup) syncedProgress++;
      }
    }

    state.corpus.cards = Array.from(existingMap.values());
    if (Array.isArray(backup.corpus.exercises)) {
      const exMap = new Map((state.corpus.exercises || []).map((e) => [e.id, e]));
      backup.corpus.exercises.forEach((e) => e.id && exMap.set(e.id, e));
      state.corpus.exercises = Array.from(exMap.values());
    }
    if (Array.isArray(backup.corpus.units)) {
      const uMap = new Map((state.corpus.units || []).map((u) => [u.id, u]));
      backup.corpus.units.forEach((u) => u.id && uMap.set(u.id, u));
      state.corpus.units = Array.from(uMap.values());
    }

    // Merge activity logs (take max per day)
    for (const [day, stats] of Object.entries(backup.activity || {})) {
      const cur = state.activity[day] || { reviewed: 0, learned: 0, correct: 0, wrong: 0, passes: 0 };
      state.activity[day] = {
        reviewed: Math.max(cur.reviewed || 0, stats.reviewed || 0),
        learned: Math.max(cur.learned || 0, stats.learned || 0),
        correct: Math.max(cur.correct || 0, stats.correct || 0),
        wrong: Math.max(cur.wrong || 0, stats.wrong || 0),
        passes: Math.max(cur.passes || 0, stats.passes || 0)
      };
    }

    state.importHistory.unshift({
      date: todayStr(),
      title: `跨设备进度同步 (${backup.updated_at ? backup.updated_at.slice(0, 10) : todayStr()})`,
      addedCards,
      updatedCards: syncedProgress
    });

    saveState(state);
    return { kind: 'backup', addedCards, updatedCards: syncedProgress, totalCards: state.corpus.cards.length };
  }

  function addManualCard(state, payload) {
    const nums = state.corpus.cards
      .map((c) => {
        const m = /^C(\d+)$/.exec(c.id || '');
        return m ? parseInt(m[1], 10) : 0;
      });
    const nextNum = (nums.length ? Math.max(...nums) : 0) + 1;
    const id = 'C' + String(nextNum).padStart(3, '0');
    const card = normalizeCard({
      id,
      type: payload.type || 'chunk',
      subtype: payload.category === 'word' ? 'word' : null,
      source_exercise_ids: ['CUSTOM'],
      front_zh: payload.front_zh.trim(),
      back_en: payload.back_en.trim(),
      original_attempt: payload.original_attempt ? payload.original_attempt.trim() : null,
      explanation_zh: payload.explanation_zh ? payload.explanation_zh.trim() : '手动录入个人高频表达。',
      transfer_example_en: payload.transfer_example_en ? payload.transfer_example_en.trim() : '',
      priority: Number(payload.priority) || 3,
      tags: payload.tags && payload.tags.length ? payload.tags : ['手动录入'],
      review: defaultReview(null)
    });
    state.corpus.cards.unshift(card);
    saveState(state);
    return card;
  }

  function buildChatGPTFeedbackPrompt(state) {
    const cards = state.corpus.cards;
    const weak = cards
      .filter((c) => (c.review.lapses > 0 || (c.priority === 3 && c.review.state !== 'transferred')))
      .sort((a, b) => (b.review.lapses - a.review.lapses) || (b.priority - a.priority))
      .slice(0, 15);
    const masteredCount = cards.filter((c) => c.review.state === 'transferred').length;
    const recalledCount = cards.filter((c) => c.review.state === 'recalled').length;

    const lines = [
      `【来自语块实验室的复习进度同步 · ${todayStr()}】`,
      `当前语料库共 ${cards.length} 张卡：已灵活迁移 ${masteredCount} 张｜能独立复现 ${recalledCount} 张｜待攻克高优/易错表达如下：`,
      ''
    ];
    weak.forEach((c, idx) => {
      const wrongTag = c.original_attempt ? `（曾误写：${c.original_attempt}）` : '';
      const lapseTag = c.review.lapses > 0 ? ` [失误${c.review.lapses}次]` : '';
      lines.push(`${idx + 1}. ${c.id} ${c.front_zh} → ${c.back_en}${wrongTag}${lapseTag}`);
    });
    lines.push('');
    lines.push('请在下一次翻译训练出题时，刻意穿插考察以上薄弱搭配与介词框架；评改完成后，请继续输出增量更新的 `个人英语表达语料库_v*.json`（保持已有卡片 ID 不变）。');
    return lines.join('\n');
  }

  window.LexStorage = {
    todayStr,
    loadState,
    saveState,
    createInitialState,
    recordActivity,
    getStreakDays,
    mergeImportedJSON,
    addManualCard,
    buildChatGPTFeedbackPrompt,
    classifyCategory
  };
})();
