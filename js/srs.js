// srs.js — SM-2 Spaced Repetition + Baicizhan-style Multi-Dimensional Rolling Drill Engine
(function () {
  const PREP_TRAPS = {
    of: ['from', 'for', 'to'],
    from: ['of', 'in', 'by'],
    for: ['of', 'to', 'on'],
    into: ['to', 'in', 'onto'],
    to: ['for', 'of', 'with'],
    in: ['on', 'at', 'into'],
    on: ['in', 'upon', 'at'],
    with: ['to', 'by', 'for'],
    between: ['among', 'in', 'of'],
    amid: ['from', 'in', 'among']
  };

  function addDays(dateStr, days) {
    const parts = dateStr.split('-').map(Number);
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function primaryVariant(backEn) {
    if (!backEn) return '';
    // Split alternatives on ' / ' or '; ' while keeping 'a kind / benevolent...' intact if no spaces
    const first = backEn.split(/\s*\/\s*|\s*;\s*/)[0].trim();
    return first;
  }

  function cleanForCompare(str) {
    return (str || '')
      .toLowerCase()
      .replace(/[’‘`]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/\.\.\.|…/g, '')
      .replace(/\([^)]*\)/g, (m) => m.slice(1, -1)) // red thread(s) -> red threads (also checked without parens)
      .replace(/[^a-z0-9'\-\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function expandAcceptableVariants(backEn) {
    const parts = (backEn || '').split(/\s*\/\s*|\s*;\s*/).map((s) => s.trim()).filter(Boolean);
    const variants = new Set();
    for (const p of parts) {
      // Handle optional suffix like thread(s)
      const withOpt = p.replace(/\(([^)]+)\)/g, '$1');
      const withoutOpt = p.replace(/\(([^)]+)\)/g, '');
      [withOpt, withoutOpt].forEach((v) => {
        const c = cleanForCompare(v);
        if (c) variants.add(c);
        // Also strip trailing placeholder words like "something" / "someone" / "doing"
        const stripped = c.replace(/\b(something|someone|doing|a and b|a|b)\b/g, '').replace(/\s+/g, ' ').trim();
        if (stripped && stripped.split(' ').length >= 2) variants.add(stripped);
      });
    }
    return Array.from(variants);
  }

  function checkTypedAnswer(input, target) {
    const userClean = cleanForCompare(input);
    if (!userClean) return { exact: false, close: false, score: 0, diffTokens: [] };
    const variants = expandAcceptableVariants(target);
    let bestScore = 0;
    let bestTarget = variants[0] || cleanForCompare(target);

    for (const v of variants) {
      if (userClean === v) {
        return { exact: true, close: true, score: 1, matchedTarget: v, diffTokens: [] };
      }
      const uWords = userClean.split(' ');
      const vWords = v.split(' ');
      const vSet = new Set(vWords);
      let hits = 0;
      uWords.forEach((w) => { if (vSet.has(w)) hits++; });
      const score = (2 * hits) / (uWords.length + vWords.length);
      if (score > bestScore) {
        bestScore = score;
        bestTarget = v;
      }
    }

    // Build word-level diff against bestTarget
    const uWords = userClean.split(' ');
    const tWords = bestTarget.split(' ');
    const diffTokens = tWords.map((tw, idx) => ({
      expected: tw,
      got: uWords[idx] || '',
      ok: uWords[idx] === tw || uWords.includes(tw)
    }));

    return {
      exact: false,
      close: bestScore >= 0.78,
      score: bestScore,
      matchedTarget: bestTarget,
      diffTokens
    };
  }

  function isCardDue(card, today) {
    const r = card.review || {};
    if (r.state === 'new') return false;
    if (!r.due_date) return true;
    return r.due_date <= today;
  }

  function getTodayStats(state) {
    const today = window.LexStorage.todayStr();
    const cards = state.corpus.cards;
    const due = cards.filter((c) => isCardDue(c, today));
    const newCards = cards.filter((c) => c.review.state === 'new');
    const todayLog = state.activity[today] || { reviewed: 0, learned: 0, correct: 0, wrong: 0, passes: 0 };
    const dailyLimit = state.settings.dailyNewLimit || 8;
    const remainingNew = Math.max(0, dailyLimit - (todayLog.learned || 0));
    return {
      today,
      dueCount: due.length,
      newTotal: newCards.length,
      todayNewQuota: Math.min(remainingNew, newCards.length),
      todayLog,
      dailyLimit
    };
  }

  function cardPriorityScore(card, prioritizePhrases) {
    let score = (card.priority || 2) * 100;
    if (card.review.starred) score += 250;
    if (card.review.lapses > 0) score += card.review.lapses * 60;
    if (prioritizePhrases && card.category === 'phrase') score += 35;
    if (card.type === 'correction') score += 25;
    return score;
  }

  function getModesForCard(card, intensity) {
    const st = card.review.state || 'new';
    const hasCloze = Boolean(buildClozeData(card));
    const canAssemble = buildAssembleData(card) !== null;

    if (intensity === 'single') {
      return [st === 'new' && hasCloze ? 'cloze' : 'recall'];
    }
    if (intensity === 'fast') {
      if (st === 'new') return ['choice', 'recall'];
      if (st === 'recognized') return [hasCloze ? 'cloze' : (canAssemble ? 'assemble' : 'choice'), 'recall'];
      return ['recall'];
    }
    // Standard Baicizhan multi-dimensional multi-pass
    if (st === 'new') {
      const mid = card.category === 'sentence'
        ? (hasCloze ? 'cloze' : (canAssemble ? 'assemble' : 'choice'))
        : (canAssemble ? 'assemble' : (hasCloze ? 'cloze' : 'choice'));
      const modes = ['choice'];
      if (mid !== 'choice') modes.push(mid);
      modes.push('recall');
      return modes;
    }
    if (st === 'recognized') {
      const first = hasCloze ? 'cloze' : (canAssemble ? 'assemble' : 'choice');
      return [first, 'recall'];
    }
    if (st === 'recalled') {
      if (hasCloze && (card.category === 'sentence' || card.priority === 3)) {
        return ['cloze', 'recall'];
      }
      return ['recall'];
    }
    return ['recall'];
  }

  function selectSessionCards(state, scope) {
    const today = window.LexStorage.todayStr();
    const cards = state.corpus.cards;
    const prioritizePhrases = state.settings.prioritizePhrases;
    const sortFn = (a, b) => cardPriorityScore(b, prioritizePhrases) - cardPriorityScore(a, prioritizePhrases);

    if (scope === 'daily') {
      const due = cards.filter((c) => isCardDue(c, today)).sort(sortFn);
      const todayLog = state.activity[today] || { learned: 0 };
      const limit = Math.max(1, (state.settings.dailyNewLimit || 8) - (todayLog.learned || 0));
      const newPool = cards.filter((c) => c.review.state === 'new').sort(sortFn);
      // If today's quota is already done and no due cards, offer 6 extra unmastered cards
      let picked = [...due.slice(0, 20), ...newPool.slice(0, limit)];
      if (!picked.length) {
        picked = cards
          .filter((c) => c.review.state !== 'transferred')
          .sort(sortFn)
          .slice(0, 8);
      }
      return picked;
    }

    if (scope === 'phrase') {
      return cards
        .filter((c) => c.category === 'phrase')
        .sort((a, b) => {
          const aDue = isCardDue(a, today) ? 1 : 0;
          const bDue = isCardDue(b, today) ? 1 : 0;
          if (bDue !== aDue) return bDue - aDue;
          const aMastered = a.review.state === 'transferred' ? 1 : 0;
          const bMastered = b.review.state === 'transferred' ? 1 : 0;
          if (aMastered !== bMastered) return aMastered - bMastered;
          return sortFn(a, b);
        })
        .slice(0, 10);
    }

    if (scope === 'correction') {
      return cards
        .filter((c) => c.type === 'correction' || c.original_attempt)
        .sort((a, b) => {
          const aMastered = a.review.state === 'transferred' ? 1 : 0;
          const bMastered = b.review.state === 'transferred' ? 1 : 0;
          if (aMastered !== bMastered) return aMastered - bMastered;
          return sortFn(a, b);
        })
        .slice(0, 10);
    }

    if (scope === 'sentence') {
      return cards
        .filter((c) => c.category === 'sentence')
        .sort((a, b) => {
          const aMastered = a.review.state === 'transferred' ? 1 : 0;
          const bMastered = b.review.state === 'transferred' ? 1 : 0;
          if (aMastered !== bMastered) return aMastered - bMastered;
          return sortFn(a, b);
        })
        .slice(0, 6);
    }

    if (scope === 'word') {
      return cards
        .filter((c) => c.category === 'word')
        .sort(sortFn)
        .slice(0, 12);
    }

    if (scope === 'starred') {
      return cards.filter((c) => c.review.starred).sort(sortFn);
    }

    if (scope === 'quiz') {
      const shuffled = [...cards].sort(() => Math.random() - 0.5);
      return shuffled.slice(0, 10);
    }

    // Single-card practice: scope = 'card:C001'
    if (scope && scope.startsWith('card:')) {
      const id = scope.slice(5);
      const found = cards.find((c) => c.id === id);
      return found ? [found] : [];
    }

    return cards.slice(0, 8);
  }

  // Build interleaved rolling queue (Baicizhan-style wave interleaving)
  function buildSession(state, scope) {
    const selected = selectSessionCards(state, scope);
    if (!selected.length) return null;

    const intensity = scope === 'quiz' ? 'fast' : (state.settings.drillIntensity || 'standard');
    const cardModes = new Map();
    let maxPasses = 0;

    selected.forEach((card) => {
      const modes = scope.startsWith('card:')
        ? ['choice', ...(buildAssembleData(card) ? ['assemble'] : []), ...(buildClozeData(card) ? ['cloze'] : []), 'recall']
        : getModesForCard(card, intensity);
      cardModes.set(card.id, modes);
      if (modes.length > maxPasses) maxPasses = modes.length;
    });

    // Interleave by wave so the same card returns after 3-5 other cards
    const queue = [];
    const waveSize = 4;
    for (let start = 0; start < selected.length; start += waveSize) {
      const batch = selected.slice(start, start + waveSize);
      for (let pass = 0; pass < maxPasses; pass++) {
        for (const card of batch) {
          const modes = cardModes.get(card.id);
          if (pass < modes.length) {
            queue.push({
              cardId: card.id,
              mode: modes[pass],
              passIndex: pass,
              totalPasses: modes.length,
              isRetry: false
            });
          }
        }
      }
    }

    return {
      scope,
      cardIds: selected.map((c) => c.id),
      queue,
      cursor: 0,
      completedSteps: 0,
      cardTracker: Object.fromEntries(
        selected.map((c) => [
          c.id,
          {
            wasNew: c.review.state === 'new',
            mistakes: 0,
            passedModes: [],
            finished: false
          }
        ])
      ),
      stats: { correct: 0, wrong: 0, startedAt: Date.now() }
    };
  }

  // Build 4-option multiple choice data (includes original_attempt as high-value trap!)
  function buildChoiceData(card, allCards) {
    const correctText = primaryVariant(card.back_en);
    const options = [{ text: correctText, isCorrect: true, isTrap: false }];
    const seen = new Set([cleanForCompare(correctText)]);

    // Inject user's own past mistake if available & distinct
    if (card.original_attempt && card.original_attempt.trim()) {
      const trapClean = cleanForCompare(card.original_attempt);
      if (trapClean && !seen.has(trapClean)) {
        seen.add(trapClean);
        options.push({
          text: card.original_attempt.trim(),
          isCorrect: false,
          isTrap: true
        });
      }
    }

    // Prefer same-category distractors of similar length
    const candidates = allCards
      .filter((c) => c.id !== card.id && c.category === card.category)
      .sort(() => Math.random() - 0.5);
    const fallback = allCards
      .filter((c) => c.id !== card.id && c.category !== card.category)
      .sort(() => Math.random() - 0.5);

    for (const cand of [...candidates, ...fallback]) {
      if (options.length >= 4) break;
      const txt = primaryVariant(cand.back_en);
      const norm = cleanForCompare(txt);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        options.push({ text: txt, isCorrect: false, isTrap: false, sourceZh: cand.front_zh });
      }
    }

    // Shuffle options
    for (let i = options.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [options[i], options[j]] = [options[j], options[i]];
    }
    return { options };
  }

  // Build word/chunk assembly data (tap tokens in order + preposition/error distractors)
  function buildAssembleData(card) {
    const target = primaryVariant(card.back_en).replace(/\.{3}|…/g, '').trim();
    const rawWords = target.split(/\s+/).filter(Boolean);
    if (rawWords.length < 2) return null; // Single word cannot be assembled

    // Group into 3-8 chips if very long
    let answerChunks = [];
    if (rawWords.length <= 8) {
      answerChunks = rawWords;
    } else {
      const step = rawWords.length <= 14 ? 2 : 3;
      for (let i = 0; i < rawWords.length; i += step) {
        answerChunks.push(rawWords.slice(i, i + step).join(' '));
      }
    }

    // Build 1-2 smart distractor chips (preposition trap or word from original_attempt)
    const distractors = [];
    const lowerSet = new Set(answerChunks.map((t) => t.toLowerCase().replace(/[^a-z']/g, '')));

    if (card.original_attempt) {
      const origWords = card.original_attempt.replace(/\.{3}|…/g, '').split(/\s+/).filter((w) => w.length >= 2);
      for (const ow of origWords) {
        const clean = ow.toLowerCase().replace(/[^a-z']/g, '');
        if (clean && !lowerSet.has(clean) && !distractors.includes(ow)) {
          distractors.push(ow);
          lowerSet.add(clean);
          if (distractors.length >= 1) break;
        }
      }
    }

    for (const tok of answerChunks) {
      if (distractors.length >= 2) break;
      const clean = tok.toLowerCase().replace(/[^a-z]/g, '');
      if (PREP_TRAPS[clean]) {
        const cand = PREP_TRAPS[clean].find((p) => !lowerSet.has(p));
        if (cand) {
          distractors.push(cand);
          lowerSet.add(cand);
        }
      }
    }

    const pool = [
      ...answerChunks.map((text, idx) => ({ id: `a_${idx}`, text, isDistractor: false })),
      ...distractors.map((text, idx) => ({ id: `d_${idx}`, text, isDistractor: true }))
    ];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }

    return {
      targetText: target,
      answerChunks,
      pool
    };
  }

  // Build Cloze context fill-in-the-blank data
  function buildClozeData(card) {
    // 1. Explicit ChatGPT sentence dictation spans
    if (card.dictation && card.dictation.sentence_en && Array.isArray(card.dictation.blank_spans) && card.dictation.blank_spans.length) {
      const sentence = card.dictation.sentence_en;
      const spans = card.dictation.blank_spans;
      const segments = [];
      let cursor = 0;
      let blanks = [];

      for (const span of spans) {
        const idx = sentence.toLowerCase().indexOf(span.toLowerCase(), cursor);
        if (idx !== -1) {
          if (idx > cursor) segments.push({ type: 'text', value: sentence.slice(cursor, idx) });
          const actual = sentence.slice(idx, idx + span.length);
          segments.push({ type: 'blank', answer: actual, index: blanks.length });
          blanks.push(actual);
          cursor = idx + span.length;
        }
      }
      if (blanks.length) {
        if (cursor < sentence.length) segments.push({ type: 'text', value: sentence.slice(cursor) });
        return { segments, blanks, fullSentence: sentence };
      }
    }

    // 2. Context cloze from transfer_example_en for phrases & words
    const example = card.transfer_example_en || '';
    if (!example) return null;

    const variants = (card.back_en || '').split(/\s*\/\s*|\s*;\s*/).map((s) =>
      s.replace(/\.{3}|…/g, '').replace(/\([^)]*\)/g, '').replace(/\b(something|someone|doing|A and B|A|B)\b/gi, '').replace(/\s+/g, ' ').trim()
    ).filter((s) => s.length >= 3);

    for (const v of variants) {
      // Try exact substring match first
      const re = new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const m = re.exec(example);
      if (m) {
        const before = example.slice(0, m.index);
        const match = m[0];
        const after = example.slice(m.index + match.length);
        return {
          segments: [
            ...(before ? [{ type: 'text', value: before }] : []),
            { type: 'blank', answer: match, index: 0 },
            ...(after ? [{ type: 'text', value: after }] : [])
          ],
          blanks: [match],
          fullSentence: example
        };
      }
      // Try matching first 2-3 content words stem (e.g. "breathe new life into" -> "breathes new life into")
      const words = v.split(' ');
      if (words.length >= 2) {
        const stemRegexStr = words.map((w, i) => {
          const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          if (i === 0 && esc.length >= 4) return esc.slice(0, -1) + '[a-z]*';
          return esc + '[a-z]*';
        }).join('\\s+');
        try {
          const mre = new RegExp(stemRegexStr, 'i');
          const mm = mre.exec(example);
          if (mm) {
            const before = example.slice(0, mm.index);
            const match = mm[0];
            const after = example.slice(mm.index + match.length);
            return {
              segments: [
                ...(before ? [{ type: 'text', value: before }] : []),
                { type: 'blank', answer: match, index: 0 },
                ...(after ? [{ type: 'text', value: after }] : [])
              ],
              blanks: [match],
              fullSentence: example
            };
          }
        } catch (_) {}
      }
    }
    return null;
  }

  // Apply SM-2 + 4-stage mastery state update when a card finishes its session passes
  // rating: 1=Again(重来), 2=Hard(模糊), 3=Good(复现), 4=Easy(已迁移)
  function applySRSResult(card, rating, passedModes, sessionMistakes) {
    const today = window.LexStorage.todayStr();
    const r = card.review;
    r.review_count = (r.review_count || 0) + 1;
    r.last_review = new Date().toISOString();

    const dimSet = new Set(r.dimensions_passed || []);
    (passedModes || []).forEach((m) => dimSet.add(m));
    r.dimensions_passed = Array.from(dimSet);

    const priorityFactor = card.priority === 3 ? 0.8 : 1.0;

    if (rating === 1) {
      r.lapses = (r.lapses || 0) + 1;
      r.streak = 0;
      r.interval = 1;
      r.ease = Math.max(1.3, (r.ease || 2.5) - 0.2);
      r.state = r.state === 'new' ? 'recognized' : 'recognized';
      r.due_date = addDays(today, 1);
      return r;
    }

    if (rating === 2) {
      r.streak = Math.max(1, (r.streak || 0));
      r.ease = Math.max(1.4, (r.ease || 2.5) - 0.12);
      r.interval = Math.max(1, Math.round((r.interval ? r.interval * 1.2 : 1) * priorityFactor));
      if (r.state === 'new') r.state = 'recognized';
      else if (r.state === 'transferred') r.state = 'recalled';
      r.due_date = addDays(today, r.interval);
      return r;
    }

    // rating 3 (Good) or 4 (Easy / Transferred)
    r.streak = (r.streak || 0) + 1;
    if (rating === 4) {
      r.ease = Math.min(3.0, (r.ease || 2.5) + 0.15);
    }

    if (r.interval <= 0) {
      r.interval = rating === 4 ? 3 : 1;
    } else if (r.interval === 1) {
      r.interval = rating === 4 ? 5 : 3;
    } else {
      const mult = rating === 4 ? r.ease * 1.25 : r.ease;
      r.interval = Math.max(2, Math.round(r.interval * mult * priorityFactor));
    }
    r.interval = Math.min(r.interval, 90);
    r.due_date = addDays(today, r.interval);

    // Promote 4-stage mastery state: new -> recognized -> recalled -> transferred
    if (rating === 4 && sessionMistakes === 0) {
      r.state = r.state === 'new' ? 'recalled' : 'transferred';
    } else {
      if (r.state === 'new') r.state = sessionMistakes === 0 ? 'recalled' : 'recognized';
      else if (r.state === 'recognized') r.state = 'recalled';
      else if (r.state === 'recalled' && (r.streak >= 2 || r.dimensions_passed.length >= 2)) {
        r.state = 'transferred';
      }
    }
    return r;
  }

  window.LexSRS = {
    addDays,
    primaryVariant,
    cleanForCompare,
    checkTypedAnswer,
    isCardDue,
    getTodayStats,
    buildSession,
    buildChoiceData,
    buildAssembleData,
    buildClozeData,
    applySRSResult
  };
})();
