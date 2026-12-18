// app.js — Lexicon Lab · 语块实验室 Main Application
(function () {
  const { loadState, saveState, recordActivity, getStreakDays, mergeImportedJSON, addManualCard, buildChatGPTFeedbackPrompt, createInitialState, todayStr } = window.LexStorage;
  const { getTodayStats, buildSession, buildChoiceData, buildAssembleData, buildClozeData, checkTypedAnswer, applySRSResult, primaryVariant } = window.LexSRS;

  let state = loadState();
  let activeTab = 'today'; // today | library | essays | stats | manage
  let diagIndex = 0;

  // Library UI state
  let libSubTab = 'phrase'; // phrase | correction | sentence | word | grammar
  let libQuery = '';
  let libFilter = 'all'; // all | p3 | new | learning | mastered | starred
  let libMaskEn = false;
  let libUnmaskedIds = new Set();

  // Essay UI state
  let selectedEssayId = 'T01';
  let essayViewMode = 'both'; // both | standard | advanced | compare | recite
  let reciteRevealed = new Set();

  // Study Session state
  let session = null;
  let stepState = null;

  // Overlays
  let activeGlossary = null;
  let activeModal = null; // null | 'pasteJson' | 'addCard' | { type: 'cardDetail', id }
  let toastTimer = null;
  let toastMsg = '';

  // ---------- Utilities ----------
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg) {
    toastMsg = msg;
    renderToast();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastMsg = '';
      renderToast();
    }, 2600);
  }

  function renderToast() {
    let el = document.getElementById('lex-toast');
    if (!toastMsg) {
      if (el) el.remove();
      return;
    }
    if (!el) {
      el = document.createElement('div');
      el.id = 'lex-toast';
      el.className = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = toastMsg;
  }

  function applyTheme() {
    const t = state.settings.theme || 'system';
    if (t === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else if (t === 'light') {
      document.documentElement.setAttribute('data-theme', 'light');
    } else {
      const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    }
  }

  // Native iOS / macOS Web Speech TTS
  function speak(text) {
    if (!('speechSynthesis' in window) || !text) {
      showToast('当前浏览器暂不支持语音朗读');
      return;
    }
    const clean = text.replace(/…|\.\.\./g, ' ').replace(/\s*\/\s*/g, ', ').trim();
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(clean);
    const accent = state.settings.ttsAccent || 'en-US';
    utter.lang = accent;
    utter.rate = state.settings.ttsRate || 0.92;
    const voices = window.speechSynthesis.getVoices() || [];
    const preferred = voices.find((v) => v.lang === accent && /Samantha|Daniel|Alex|Karen|Ava|Allison|Serena/i.test(v.name))
      || voices.find((v) => v.lang === accent)
      || voices.find((v) => v.lang && v.lang.startsWith('en'));
    if (preferred) utter.voice = preferred;
    window.speechSynthesis.speak(utter);
  }

  // Glossary Matcher (supports exact & common inflections)
  function lookupGlossary(word) {
    const low = (word || '').toLowerCase();
    const g = state.glossary || {};
    if (g[low]) return g[low];
    const stems = [
      low.replace(/s$/, ''),
      low.replace(/es$/, ''),
      low.replace(/ed$/, ''),
      low.replace(/ed$/, 'e'),
      low.replace(/ing$/, ''),
      low.replace(/ing$/, 'e'),
      low.replace(/ies$/, 'y')
    ];
    for (const s of stems) {
      if (s.length >= 4 && g[s]) return g[s];
    }
    return null;
  }

  function decorateEn(text) {
    const safe = esc(text || '');
    if (!state.settings.showGlossary) return safe;
    return safe.replace(/\b([A-Za-z][A-Za-z\-]{3,})\b/g, (m) => {
      const hit = lookupGlossary(m);
      if (!hit) return m;
      return `<span class="gloss-word" data-gloss="${esc(hit.word.toLowerCase())}">${m}</span>`;
    });
  }

  function stateLabel(st) {
    return { new: '未学', recognized: '能识别', recalled: '能复现', transferred: '已迁移' }[st] || '未学';
  }

  function modeLabel(mode) {
    return {
      choice: '语义避坑 · 四选一',
      assemble: '词块拼装 · 语序搭配',
      cloze: '语境填空 · 关键挖空',
      recall: '纯中盲默 · 主动复现'
    }[mode] || '复现训练';
  }

  function categoryLabel(cat) {
    return { phrase: '短语语块', sentence: '整句框架', word: '重点单词' }[cat] || '语块';
  }

  function exerciseTitle(id) {
    const ex = (state.corpus.exercises || []).find((e) => e.id === id);
    return ex ? ex.title : (id === 'CUSTOM' ? '手动录入' : id);
  }

  // ---------- Icons ----------
  const ICONS = {
    today: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
    library: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>`,
    essays: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>`,
    stats: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>`,
    manage: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
    sound: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`,
    star: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
    starFilled: `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
    close: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
    sun: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`
  };

  // ---------- Study Session Controller ----------
  function startSession(scope) {
    const s = buildSession(state, scope);
    if (!s) {
      showToast('当前分组暂无可练卡片');
      return;
    }
    session = s;
    initCurrentStep();
    render();
  }

  function currentCard() {
    if (!session || session.cursor >= session.queue.length) return null;
    const item = session.queue[session.cursor];
    return state.corpus.cards.find((c) => c.id === item.cardId) || null;
  }

  function initCurrentStep() {
    if (!session || session.cursor >= session.queue.length) {
      stepState = null;
      return;
    }
    const item = session.queue[session.cursor];
    const card = currentCard();
    if (!card) return;

    stepState = {
      mode: item.mode,
      answered: false,
      isCorrect: null,
      revealed: false,
      choiceData: item.mode === 'choice' ? buildChoiceData(card, state.corpus.cards) : null,
      selectedChoiceIdx: null,
      assembleData: item.mode === 'assemble' ? buildAssembleData(card) : null,
      pickedChipIds: [],
      clozeData: item.mode === 'cloze' ? buildClozeData(card) : null,
      clozeValues: [],
      clozeResults: [],
      recallInput: '',
      recallCheck: null
    };

    // Fallback if cloze or assemble unavailable
    if (stepState.mode === 'assemble' && !stepState.assembleData) {
      stepState.mode = 'recall';
    }
    if (stepState.mode === 'cloze' && !stepState.clozeData) {
      stepState.mode = 'recall';
    }
    if (stepState.clozeData) {
      stepState.clozeValues = stepState.clozeData.blanks.map(() => '');
    }
  }

  function scheduleInSessionRetry(item) {
    // Re-insert the missed step 2-3 items ahead (rolling Baicizhan reinforcement!)
    const insertAt = Math.min(session.queue.length, session.cursor + 3);
    session.queue.splice(insertAt, 0, {
      ...item,
      isRetry: true
    });
  }

  function handleNonRecallOutcome(ok) {
    const item = session.queue[session.cursor];
    const card = currentCard();
    const tr = session.cardTracker[card.id];
    stepState.answered = true;
    stepState.isCorrect = ok;

    if (ok) {
      session.stats.correct++;
      if (!tr.passedModes.includes(stepState.mode)) tr.passedModes.push(stepState.mode);
      recordActivity(state, { correct: 1, passes: 1 });
    } else {
      session.stats.wrong++;
      tr.mistakes++;
      recordActivity(state, { wrong: 1, passes: 1 });
      scheduleInSessionRetry(item);
    }
    saveState(state);
    render();
  }

  function advanceAfterStep() {
    const item = session.queue[session.cursor];
    const card = currentCard();
    const tr = session.cardTracker[card.id];

    // If this was the final pass for the card and not a recall card (e.g. single cloze), finalize SRS
    const hasMoreForCard = session.queue.slice(session.cursor + 1).some((q) => q.cardId === card.id);
    if (!hasMoreForCard && !tr.finished && stepState.mode !== 'recall') {
      const rating = tr.mistakes === 0 ? 3 : 2;
      applySRSResult(card, rating, tr.passedModes, tr.mistakes);
      recordActivity(state, { reviewed: 1, learned: tr.wasNew ? 1 : 0 });
      tr.finished = true;
      saveState(state);
    }

    session.cursor++;
    session.completedSteps++;
    initCurrentStep();
    render();
  }

  function handleRecallRating(rating) {
    const item = session.queue[session.cursor];
    const card = currentCard();
    const tr = session.cardTracker[card.id];

    if (rating === 1) {
      // Again: re-insert into this session + record mistake
      session.stats.wrong++;
      tr.mistakes++;
      recordActivity(state, { wrong: 1, passes: 1 });
      // Insert a quick choice/assemble refresh if possible, then recall again
      scheduleInSessionRetry(item);
      applySRSResult(card, 1, tr.passedModes, tr.mistakes);
      saveState(state);
      session.cursor++;
      session.completedSteps++;
      initCurrentStep();
      render();
      return;
    }

    session.stats.correct++;
    if (!tr.passedModes.includes('recall')) tr.passedModes.push('recall');
    applySRSResult(card, rating, tr.passedModes, tr.mistakes);
    recordActivity(state, {
      reviewed: tr.finished ? 0 : 1,
      learned: (!tr.finished && tr.wasNew) ? 1 : 0,
      correct: 1,
      passes: 1
    });
    tr.finished = true;
    saveState(state);

    session.cursor++;
    session.completedSteps++;
    initCurrentStep();
    render();
  }

  // ---------- Renderers ----------
  function renderTodayTab() {
    const s = getTodayStats(state);
    const streak = getStreakDays(state);
    const cards = state.corpus.cards;
    const phrasesCount = cards.filter((c) => c.category === 'phrase').length;
    const errCount = cards.filter((c) => c.type === 'correction' || c.original_attempt).length;
    const sentCount = cards.filter((c) => c.category === 'sentence').length;
    const starredCount = cards.filter((c) => c.review.starred).length;

    const targetTotal = Math.max(1, s.dailyLimit + s.dueCount);
    const doneToday = s.todayLog.reviewed || 0;
    const pct = Math.min(100, Math.round((doneToday / targetTotal) * 100));
    const dash = 213.6;
    const offset = dash - (dash * pct) / 100;

    const patterns = (state.corpus.units && state.corpus.units[0]?.assessment?.diagnostic_patterns)
      || state.corpus.diagnostic_patterns || [];
    const curDiag = patterns[diagIndex % Math.max(1, patterns.length)];

    const intensityName = { standard: '多维3轮滚动', fast: '精简2轮滚动', single: '单轮速刷' }[state.settings.drillIntensity] || '多维3轮滚动';

    return `
      <div class="top-header">
        <div>
          <div class="brand-kicker">LEXICON LAB · ${esc(state.corpus.date || todayStr())}</div>
          <h1 class="page-title">今日表达训练</h1>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <span class="badge badge-accent">连续 ${streak} 天</span>
          <button class="icon-btn" data-action="cycleTheme" title="切换明暗主题">${ICONS.sun}</button>
        </div>
      </div>

      <div class="hero-card">
        <div class="hero-top">
          <div class="ring-wrap">
            <svg viewBox="0 0 80 80">
              <circle cx="40" cy="40" r="34" fill="none" stroke="var(--surface-2)" stroke-width="6.5"/>
              <circle cx="40" cy="40" r="34" fill="none" stroke="var(--accent)" stroke-width="6.5"
                stroke-linecap="round" stroke-dasharray="${dash}" stroke-dashoffset="${offset}"/>
            </svg>
            <div class="ring-center">
              <div class="ring-num">${doneToday}</div>
              <div class="ring-sub">今日完成</div>
            </div>
          </div>
          <div class="hero-metrics">
            <h2 class="hero-headline">${s.dueCount > 0 ? `有 ${s.dueCount} 个语块到期复习` : (s.todayNewQuota > 0 ? `今日新学 ${s.todayNewQuota} 个高优表达` : '今日目标已达成')}</h2>
            <p class="hero-sub">模式：${intensityName} · 优先推送 P3 错题与核心短语（中→英主动输出）</p>
          </div>
        </div>

        <div class="stat-strip">
          <div class="stat-pill">
            <div class="val" style="color:var(--warn)">${s.dueCount}</div>
            <div class="lbl">今日待复习</div>
          </div>
          <div class="stat-pill">
            <div class="val" style="color:var(--accent)">${s.todayNewQuota}</div>
            <div class="lbl">今日新词额</div>
          </div>
          <div class="stat-pill">
            <div class="val">${cards.filter((c) => c.review.state === 'transferred').length}<span style="font-size:12px;color:var(--ink-3)">/${cards.length}</span></div>
            <div class="lbl">已灵活迁移</div>
          </div>
        </div>

        <button class="btn-primary" data-action="startSession" data-scope="daily">
          <span>开始今日滚动复习</span>
          <span style="opacity:0.75;font-size:13px;font-weight:500;">→</span>
        </button>
      </div>

      <div class="section-label">
        <span>专项强化训练</span>
        ${starredCount > 0 ? `<button class="badge badge-warn" data-action="startSession" data-scope="starred">收藏重点 (${starredCount}) →</button>` : ''}
      </div>
      <div class="drill-grid">
        <button class="drill-tile" data-action="startSession" data-scope="phrase">
          <div class="drill-tile-head">
            <span class="drill-tile-title">短语语块</span>
            <span class="badge badge-accent">${phrasesCount}</span>
          </div>
          <div class="drill-tile-desc">固定搭配、动词论元与介词框架核心训练</div>
        </button>
        <button class="drill-tile" data-action="startSession" data-scope="correction">
          <div class="drill-tile-head">
            <span class="drill-tile-title">错题避坑</span>
            <span class="badge badge-p3">${errCount}</span>
          </div>
          <div class="drill-tile-desc">直面过往中式直译陷阱，打断错误反射</div>
        </button>
        <button class="drill-tile" data-action="startSession" data-scope="sentence">
          <div class="drill-tile-head">
            <span class="drill-tile-title">整句挖空</span>
            <span class="badge badge-p2">${sentCount}</span>
          </div>
          <div class="drill-tile-desc">主干结构、对称句式与高阶迁移框</div>
        </button>
        <button class="drill-tile" data-action="startSession" data-scope="quiz">
          <div class="drill-tile-head">
            <span class="drill-tile-title">随机速测</span>
            <span class="badge badge-muted">10 题</span>
          </div>
          <div class="drill-tile-desc">跨主题混合抽查，检验真实反应速度</div>
        </button>
      </div>

      ${curDiag ? `
        <div class="section-label">
          <span>ChatGPT 阶段核心诊断</span>
          <button style="color:var(--accent);font-size:12px;" data-action="nextDiag">换一条 (${(diagIndex % patterns.length) + 1}/${patterns.length})</button>
        </div>
        <div class="diag-card">
          <div class="diag-title">${esc(curDiag.issue)}</div>
          <div class="diag-ev">${esc(curDiag.evidence)}</div>
          <div class="diag-action">训练动作：${esc(curDiag.action)}</div>
        </div>
      ` : ''}
    `;
  }

  function renderLibraryTab() {
    const cards = state.corpus.cards;
    const counts = {
      phrase: cards.filter((c) => c.category === 'phrase').length,
      correction: cards.filter((c) => c.type === 'correction' || c.original_attempt).length,
      sentence: cards.filter((c) => c.category === 'sentence').length,
      word: cards.filter((c) => c.category === 'word').length,
      grammar: (state.corpus.units && state.corpus.units[0]?.learning?.grammar_notes?.length) || 0
    };

    let listHtml = '';
    if (libSubTab === 'grammar') {
      const notes = (state.corpus.units && state.corpus.units[0]?.learning?.grammar_notes) || [];
      listHtml = notes.map((n) => `
        <div class="card">
          <div style="font-weight:700;font-size:15.5px;margin-bottom:6px;">${esc(n.title)}</div>
          <div style="font-family:var(--font-serif-en);font-size:15px;color:var(--accent);font-weight:600;margin-bottom:8px;">${decorateEn(n.structure)}</div>
          <div class="lib-example" style="margin-bottom:8px;">例句：${decorateEn(n.example)}</div>
          <div class="lib-explain">${esc(n.note)}</div>
        </div>
      `).join('') || '<div class="card">暂无语法补讲记录</div>';
    } else {
      const q = libQuery.trim().toLowerCase();
      const filtered = cards.filter((c) => {
        if (libSubTab === 'phrase' && c.category !== 'phrase') return false;
        if (libSubTab === 'correction' && !(c.type === 'correction' || c.original_attempt)) return false;
        if (libSubTab === 'sentence' && c.category !== 'sentence') return false;
        if (libSubTab === 'word' && c.category !== 'word') return false;

        if (libFilter === 'p3' && c.priority !== 3) return false;
        if (libFilter === 'new' && c.review.state !== 'new') return false;
        if (libFilter === 'learning' && !['recognized', 'recalled'].includes(c.review.state)) return false;
        if (libFilter === 'mastered' && c.review.state !== 'transferred') return false;
        if (libFilter === 'starred' && !c.review.starred) return false;

        if (q) {
          const hay = `${c.id} ${c.front_zh} ${c.back_en} ${c.original_attempt || ''} ${c.explanation_zh || ''} ${(c.tags || []).join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      listHtml = filtered.length ? filtered.map((c) => {
        const isMasked = libMaskEn && !libUnmaskedIds.has(c.id);
        return `
          <div class="lib-item" data-card-row="${esc(c.id)}">
            <div class="lib-item-top">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span class="badge badge-p${c.priority || 2}">${esc(c.id)} · P${c.priority || 2}</span>
                <span class="mastery-pill state-${esc(c.review.state)}">${stateLabel(c.review.state)}</span>
                ${c.review.lapses > 0 ? `<span class="badge badge-warn">失误 ${c.review.lapses}</span>` : ''}
              </div>
              <div style="display:flex;align-items:center;gap:6px;">
                <button class="icon-btn" style="width:30px;height:30px;" data-action="speak" data-text="${esc(primaryVariant(c.back_en))}" title="朗读">${ICONS.sound}</button>
                <button class="icon-btn" style="width:30px;height:30px;color:${c.review.starred ? 'var(--warn)' : 'var(--ink-3)'}" data-action="toggleStar" data-id="${esc(c.id)}" title="收藏">${c.review.starred ? ICONS.starFilled : ICONS.star}</button>
                <button class="btn-soft" style="padding:5px 10px;font-size:12px;" data-action="startSession" data-scope="card:${esc(c.id)}">单卡精练</button>
              </div>
            </div>
            <div class="lib-zh">${esc(c.front_zh)}</div>
            <div class="lib-en ${isMasked ? 'masked' : ''}" ${isMasked ? `data-action="unmaskCard" data-id="${esc(c.id)}"` : ''}>
              ${decorateEn(c.back_en)}
            </div>
            ${(!isMasked && c.original_attempt) ? `<div class="lib-wrong">曾误写：${esc(c.original_attempt)}</div>` : ''}
            ${(!isMasked && c.transfer_example_en) ? `<div class="lib-example">迁移：${decorateEn(c.transfer_example_en)}</div>` : ''}
            ${(!isMasked && c.explanation_zh) ? `<div class="lib-explain">${esc(c.explanation_zh)}</div>` : ''}
          </div>
        `;
      }).join('') : `<div class="card" style="text-align:center;color:var(--ink-3);padding:32px;">没有匹配的词块</div>`;
    }

    return `
      <div class="top-header">
        <div>
          <div class="brand-kicker">CORPUS LIBRARY · ${cards.length} ITEMS</div>
          <h1 class="page-title">词句与语块库</h1>
        </div>
        <button class="btn-soft" data-action="toggleMaskEn" style="${libMaskEn ? 'background:var(--ink);color:var(--bg);' : ''}">
          ${libMaskEn ? '显示全部英文' : '遮罩英文自测'}
        </button>
      </div>

      <div class="seg-scroll">
        <button class="seg-btn ${libSubTab === 'phrase' ? 'active' : ''}" data-action="setLibTab" data-tab="phrase">短语语块 (${counts.phrase})</button>
        <button class="seg-btn ${libSubTab === 'correction' ? 'active' : ''}" data-action="setLibTab" data-tab="correction">高频错题 (${counts.correction})</button>
        <button class="seg-btn ${libSubTab === 'sentence' ? 'active' : ''}" data-action="setLibTab" data-tab="sentence">整句框架 (${counts.sentence})</button>
        <button class="seg-btn ${libSubTab === 'word' ? 'active' : ''}" data-action="setLibTab" data-tab="word">重点单词 (${counts.word})</button>
        <button class="seg-btn ${libSubTab === 'grammar' ? 'active' : ''}" data-action="setLibTab" data-tab="grammar">语法补讲 (${counts.grammar})</button>
      </div>

      ${libSubTab !== 'grammar' ? `
        <div class="search-row">
          <input id="lib-search-input" class="search-input" type="search" placeholder="搜索中文、英文、编号（如 C028）或标签…" value="${esc(libQuery)}" />
        </div>
        <div class="seg-scroll" style="margin-bottom:12px;">
          ${[
            ['all', '全部'],
            ['p3', 'P3 高优'],
            ['new', '未学'],
            ['learning', '复习中'],
            ['mastered', '已迁移'],
            ['starred', '已收藏']
          ].map(([k, lbl]) => `<button class="seg-btn ${libFilter === k ? 'active' : ''}" style="padding:5px 11px;font-size:12px;" data-action="setLibFilter" data-filter="${k}">${lbl}</button>`).join('')}
        </div>
      ` : '<div style="height:12px;"></div>'}

      ${listHtml}
    `;
  }

  function splitSentences(text, isZh) {
    if (!text) return [];
    if (isZh) {
      return text.split(/(?<=[。！？])/).map((s) => s.trim()).filter(Boolean);
    }
    return text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  }

  function renderEssaysTab() {
    const exercises = state.corpus.exercises || [];
    const ex = exercises.find((e) => e.id === selectedEssayId) || exercises[0];
    if (!ex) return '<div class="card">暂无范文数据</div>';

    const std = (ex.model_versions && ex.model_versions.standard) || ex.reference || '';
    const adv = (ex.model_versions && ex.model_versions.advanced) || '';
    const relatedCards = state.corpus.cards.filter((c) => (c.source_exercise_ids || []).includes(ex.id));

    let bodyHtml = '';
    if (essayViewMode === 'recite') {
      const zhSents = splitSentences(ex.original, true);
      const enStdSents = splitSentences(std, false);
      const enAdvSents = splitSentences(adv, false);
      const maxLen = Math.max(zhSents.length, enStdSents.length);

      bodyHtml = `
        <div class="card">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
            <span style="font-size:13px;font-weight:600;color:var(--ink-2);">逐句背诵模式（点中文卡片核对 A/B 双版）</span>
            <button class="btn-soft" style="padding:5px 10px;font-size:12px;" data-action="toggleAllRecite" data-count="${maxLen}">
              ${reciteRevealed.size >= maxLen ? '全部隐藏' : '全部展开'}
            </button>
          </div>
          ${Array.from({ length: maxLen }).map((_, idx) => {
            const key = `${ex.id}_${idx}`;
            const open = reciteRevealed.has(key);
            return `
              <div class="essay-sent-row">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;cursor:pointer;" data-action="toggleReciteSent" data-key="${key}">
                  <div style="font-family:var(--font-serif-zh);font-size:15.5px;font-weight:600;line-height:1.6;">
                    <span style="color:var(--ink-3);font-size:12px;margin-right:6px;">0${idx + 1}</span>${esc(zhSents[idx] || '')}
                  </div>
                  <span class="badge ${open ? 'badge-accent' : 'badge-muted'}">${open ? '已展开' : '揭晓'}</span>
                </div>
                ${open ? `
                  <div style="margin-top:10px;padding-left:10px;border-left:2px solid var(--accent);">
                    ${enStdSents[idx] ? `
                      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;">
                        <div class="essay-text-en" style="font-size:15.5px;"><strong style="font-family:var(--font-ui);font-size:11px;color:var(--blue);margin-right:6px;">A版</strong>${decorateEn(enStdSents[idx])}</div>
                        <button class="icon-btn" style="width:28px;height:28px;flex-shrink:0;" data-action="speak" data-text="${esc(enStdSents[idx])}">${ICONS.sound}</button>
                      </div>
                    ` : ''}
                    ${enAdvSents[idx] ? `
                      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;margin-top:6px;">
                        <div class="essay-text-en" style="font-size:15.5px;"><strong style="font-family:var(--font-ui);font-size:11px;color:var(--accent);margin-right:6px;">B版</strong>${decorateEn(enAdvSents[idx])}</div>
                        <button class="icon-btn" style="width:28px;height:28px;flex-shrink:0;" data-action="speak" data-text="${esc(enAdvSents[idx])}">${ICONS.sound}</button>
                      </div>
                    ` : ''}
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
      `;
    } else if (essayViewMode === 'compare') {
      const subText = ex.submission || (Array.isArray(ex.submission_fragments) ? ex.submission_fragments.join('\n') : '暂无完整个人译文记录');
      bodyHtml = `
        <div class="card">
          <div style="font-size:12px;font-weight:600;color:var(--ink-3);margin-bottom:6px;">中文原题</div>
          <div class="essay-text-zh">${esc(ex.original)}</div>
        </div>
        <div class="two-col-ipad" style="margin-top:12px;">
          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <span class="badge badge-warn">我的原始译文</span>
              ${ex.score != null ? `<span style="font-weight:700;">${ex.score} / 100</span>` : '<span class="badge badge-muted">片段补充</span>'}
            </div>
            <div class="essay-text-en" style="color:var(--ink-2);white-space:pre-line;">${esc(subText)}</div>
          </div>
          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <span class="badge badge-accent">A · 准确自然范文</span>
              <button class="icon-btn" style="width:30px;height:30px;" data-action="speak" data-text="${esc(std)}">${ICONS.sound}</button>
            </div>
            <div class="essay-text-en">${decorateEn(std)}</div>
          </div>
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="card">
          <div style="font-size:12px;font-weight:600;color:var(--ink-3);margin-bottom:6px;">中文原题</div>
          <div class="essay-text-zh">${esc(ex.original)}</div>
        </div>
        ${(essayViewMode === 'both' || essayViewMode === 'standard') ? `
          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
              <span class="badge badge-p2">A · 准确自然版</span>
              <button class="btn-soft" style="padding:5px 10px;font-size:12px;" data-action="speak" data-text="${esc(std)}">${ICONS.sound} 朗读全文</button>
            </div>
            <div class="essay-text-en">${decorateEn(std)}</div>
          </div>
        ` : ''}
        ${(essayViewMode === 'both' || essayViewMode === 'advanced') && adv ? `
          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
              <span class="badge badge-accent">B · 高阶书面版（润色凝练）</span>
              <button class="btn-soft" style="padding:5px 10px;font-size:12px;" data-action="speak" data-text="${esc(adv)}">${ICONS.sound} 朗读全文</button>
            </div>
            <div class="essay-text-en">${decorateEn(adv)}</div>
          </div>
        ` : ''}
      `;
    }

    return `
      <div class="top-header">
        <div>
          <div class="brand-kicker">MODEL PASSAGES · UNIT 01</div>
          <h1 class="page-title">范文与段落精读</h1>
        </div>
      </div>

      <div class="seg-scroll" style="margin-bottom:10px;">
        ${exercises.map((item) => `
          <button class="seg-btn ${item.id === ex.id ? 'active' : ''}" data-action="selectEssay" data-id="${esc(item.id)}">
            ${esc(item.title)} ${item.score != null ? `(${item.score})` : '· 补充'}
          </button>
        `).join('')}
      </div>

      <div class="seg-scroll" style="margin-bottom:14px;">
        ${[
          ['both', 'A·B 双版'],
          ['recite', '逐句背诵'],
          ['compare', '我的译文对比'],
          ['standard', '仅看 A 版'],
          ['advanced', '仅看 B 版']
        ].map(([k, lbl]) => `
          <button class="seg-btn ${essayViewMode === k ? 'active' : ''}" style="padding:6px 12px;font-size:12.5px;" data-action="setEssayMode" data-mode="${k}">${lbl}</button>
        `).join('')}
      </div>

      ${bodyHtml}

      <div class="section-label">
        <span>本篇提取语块（${relatedCards.length} 条）</span>
        <span style="font-size:11px;font-weight:400;">点击带虚线英文可查超纲词注</span>
      </div>
      <div class="card" style="padding:12px 16px;">
        ${relatedCards.slice(0, 12).map((c) => `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border);">
            <div style="min-width:0;">
              <div style="font-size:13.5px;font-weight:600;">${esc(c.front_zh)}</div>
              <div style="font-family:var(--font-serif-en);font-size:14.5px;color:var(--ink-2);">${decorateEn(primaryVariant(c.back_en))}</div>
            </div>
            <button class="btn-soft" style="padding:5px 10px;font-size:11.5px;flex-shrink:0;" data-action="startSession" data-scope="card:${esc(c.id)}">练</button>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderStatsTab() {
    const cards = state.corpus.cards;
    const total = Math.max(1, cards.length);
    const byState = {
      transferred: cards.filter((c) => c.review.state === 'transferred').length,
      recalled: cards.filter((c) => c.review.state === 'recalled').length,
      recognized: cards.filter((c) => c.review.state === 'recognized').length,
      new: cards.filter((c) => c.review.state === 'new').length
    };

    const assessed = (state.corpus.exercises || []).filter((e) => e.score != null);
    const rubric = state.corpus.score_rubric || [
      { key: 'accuracy_and_completeness', name: '信息准确性与完整性', max: 30 },
      { key: 'grammar', name: '语法准确性', max: 20 },
      { key: 'vocabulary_and_collocation', name: '词汇与搭配', max: 20 },
      { key: 'naturalness', name: '表达自然度', max: 15 },
      { key: 'syntax_conciseness', name: '句法组织与凝练性', max: 10 },
      { key: 'coherence_style', name: '篇章连贯性与质感', max: 5 }
    ];

    // Average breakdown across assessed exercises (supports array or keyed object)
    const avgBreakdown = rubric.map((r, idx) => {
      const vals = assessed.map((e) => {
        const sb = e.score_breakdown;
        if (Array.isArray(sb)) return sb[idx];
        if (sb && typeof sb === 'object') return sb[r.key] ?? sb[r.name];
        return null;
      }).filter((v) => typeof v === 'number');
      const avg = vals.length ? (vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
      return { ...r, avg: Math.round(avg * 10) / 10, pct: Math.round((avg / r.max) * 100) };
    });

    // 28-day heatmap
    const heatCells = [];
    const now = new Date();
    for (let i = 27; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const log = state.activity[k];
      const score = log ? ((log.reviewed || 0) + Math.floor((log.passes || 0) / 2)) : 0;
      const lvl = score >= 12 ? 3 : (score >= 5 ? 2 : (score >= 1 ? 1 : 0));
      heatCells.push(`<div class="heat-cell ${lvl ? 'heat-' + lvl : ''}" title="${k}: ${score} 次训练"></div>`);
    }

    // Weakest / hotspot cards
    const hotspots = cards
      .filter((c) => c.review.lapses > 0 || (c.priority === 3 && c.review.state !== 'transferred'))
      .sort((a, b) => (b.review.lapses - a.review.lapses) || (b.priority - a.priority))
      .slice(0, 6);

    return `
      <div class="top-header">
        <div>
          <div class="brand-kicker">ANALYTICS & DIAGNOSTICS</div>
          <h1 class="page-title">掌握度与复盘</h1>
        </div>
      </div>

      <div class="card">
        <div style="font-size:14px;font-weight:700;margin-bottom:14px;">四阶掌握漏斗（共 ${cards.length} 张）</div>
        ${[
          ['已灵活迁移', byState.transferred, 'var(--accent)'],
          ['能独立复现', byState.recalled, 'var(--blue)'],
          ['能语义识别', byState.recognized, 'var(--warn)'],
          ['尚未开始', byState.new, 'var(--ink-3)']
        ].map(([lbl, cnt, col]) => `
          <div class="bar-row">
            <div class="bar-label">${lbl}</div>
            <div class="bar-track"><div style="height:100%;width:${Math.round((cnt / total) * 100)}%;background:${col};border-radius:99px;"></div></div>
            <div class="bar-val">${cnt}</div>
          </div>
        `).join('')}
      </div>

      <div class="two-col-ipad" style="margin-top:12px;">
        <div class="card">
          <div style="font-size:14px;font-weight:700;margin-bottom:10px;">翻译实战成绩走势</div>
          <div style="display:flex;gap:10px;margin-bottom:14px;">
            ${assessed.map((e) => `
              <div class="stat-pill" style="flex:1;">
                <div class="val">${e.score}</div>
                <div class="lbl">${esc(e.title.replace(/^中国/, ''))}</div>
              </div>
            `).join('')}
          </div>
          ${avgBreakdown.map((b) => `
            <div class="bar-row">
              <div class="bar-label" style="width:118px;font-size:11.5px;">${esc(b.name)}</div>
              <div class="bar-track"><div style="height:100%;width:${b.pct}%;background:${b.pct < 70 ? 'var(--danger)' : 'var(--accent)'};border-radius:99px;"></div></div>
              <div class="bar-val" style="width:52px;font-size:11.5px;">${b.avg}/${b.max}</div>
            </div>
          `).join('')}
        </div>

        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div style="font-size:14px;font-weight:700;">近 28 天背诵节律</div>
            <span class="badge badge-accent">连续 ${getStreakDays(state)} 天</span>
          </div>
          <div class="heatmap">${heatCells.join('')}</div>
          <div style="margin-top:16px;font-size:13px;font-weight:700;margin-bottom:8px;">当前高优薄弱点</div>
          ${hotspots.map((c) => `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--border);">
              <div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;">
                <span class="badge badge-p${c.priority}" style="margin-right:4px;">${esc(c.id)}</span>${esc(c.front_zh)}
              </div>
              <button class="btn-soft" style="padding:4px 9px;font-size:11.5px;flex-shrink:0;" data-action="startSession" data-scope="card:${esc(c.id)}">攻克</button>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  function renderManageTab() {
    const st = state.settings;
    return `
      <div class="top-header">
        <div>
          <div class="brand-kicker">CHATGPT SYNC & PREFERENCES</div>
          <h1 class="page-title">语料与同步管理</h1>
        </div>
      </div>

      <div class="card">
        <div style="font-size:15px;font-weight:700;margin-bottom:4px;">导入 ChatGPT 最新语料</div>
        <div style="font-size:12.5px;color:var(--ink-2);margin-bottom:14px;">
          支持直接导入 ChatGPT 输出的 <code>个人英语表达语料库_v*.json</code>。按卡片 ID 增量合并，<strong>100% 保留你已有的复习进度与记忆曲线</strong>。
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <label class="btn-accent" style="cursor:pointer;">
            <span>选择 JSON 文件</span>
            <input id="import-file-input" type="file" accept=".json,application/json" style="display:none;" />
          </label>
          <button class="btn-outline" data-action="openModal" data-modal="pasteJson">粘贴 JSON 文本</button>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:10px;">
          <button class="btn-soft" data-action="openModal" data-modal="addCard">+ 手动录入新词块</button>
          <button class="btn-soft" data-action="copyChatGPTFeedback">复制薄弱点给 ChatGPT</button>
        </div>
      </div>

      <div class="card">
        <div style="font-size:15px;font-weight:700;margin-bottom:4px;">iPhone ↔ iPad 跨设备进度同步</div>
        <div style="font-size:12.5px;color:var(--ink-2);margin-bottom:14px;">
          在 iPhone/iPad 上点击「导出完整备份」直接存进 <strong>iCloud 云盘</strong>，在另一台设备点击「导入备份」即可按最新复习时间戳智能合并进度，无需注册账号。
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <button class="btn-outline" data-action="exportBackup">导出完整备份 (.json)</button>
          <label class="btn-outline" style="cursor:pointer;">
            <span>导入进度备份</span>
            <input id="import-backup-input" type="file" accept=".json,application/json" style="display:none;" />
          </label>
        </div>
      </div>

      <div class="card">
        <div style="font-size:15px;font-weight:700;margin-bottom:12px;">训练与界面偏好</div>

        <label class="field-label">每日新学卡片上限（建议 8 张）</label>
        <select class="field-select" data-setting="dailyNewLimit">
          ${[4, 6, 8, 12, 16, 20].map((n) => `<option value="${n}" ${st.dailyNewLimit === n ? 'selected' : ''}>每日 ${n} 张新卡</option>`).join('')}
        </select>

        <label class="field-label">同一词块多维度考察强度（百词斩式滚动）</label>
        <select class="field-select" data-setting="drillIntensity">
          <option value="standard" ${st.drillIntensity === 'standard' ? 'selected' : ''}>标准多维（新卡3轮：避坑选词 → 词块拼装/填空 → 纯中盲默）</option>
          <option value="fast" ${st.drillIntensity === 'fast' ? 'selected' : ''}>精简强化（新卡2轮：选词 → 盲默）</option>
          <option value="single" ${st.drillIntensity === 'single' ? 'selected' : ''}>极速单轮（直接盲默/填空）</option>
        </select>

        <label class="field-label">英文朗读口音</label>
        <select class="field-select" data-setting="ttsAccent">
          <option value="en-US" ${st.ttsAccent === 'en-US' ? 'selected' : ''}>美式英语 (en-US)</option>
          <option value="en-GB" ${st.ttsAccent === 'en-GB' ? 'selected' : ''}>英式英语 (en-GB)</option>
        </select>

        <label class="field-label">外观主题</label>
        <select class="field-select" data-setting="theme">
          <option value="system" ${st.theme === 'system' ? 'selected' : ''}>跟随系统</option>
          <option value="light" ${st.theme === 'light' ? 'selected' : ''}>浅色纸质</option>
          <option value="dark" ${st.theme === 'dark' ? 'selected' : ''}>深色墨黑</option>
        </select>

        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:14px;padding-top:12px;border-top:1px solid var(--border);">
          <div>
            <div style="font-size:13.5px;font-weight:600;">短语与固定表达优先排课</div>
            <div style="font-size:12px;color:var(--ink-3);">滚动队列中优先推送短语语块与错题</div>
          </div>
          <input type="checkbox" data-setting-bool="prioritizePhrases" ${st.prioritizePhrases ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--accent);" />
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;">
          <div>
            <div style="font-size:13.5px;font-weight:600;">显示超纲词（&gt;四级）点按释义</div>
            <div style="font-size:12px;color:var(--ink-3);">英文内 ${Object.keys(state.glossary || {}).length} 个超纲词加虚线，点按看音标与语境义</div>
          </div>
          <input type="checkbox" data-setting-bool="showGlossary" ${st.showGlossary ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--accent);" />
        </div>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <div style="font-size:14px;font-weight:700;">语料更新记录</div>
          <button style="color:var(--danger);font-size:12px;" data-action="resetAll">重置本地进度</button>
        </div>
        ${(state.importHistory || []).slice(0, 6).map((h) => `
          <div style="font-size:12.5px;color:var(--ink-2);padding:5px 0;border-bottom:1px solid var(--border);">
            <strong>${esc(h.date)}</strong> · ${esc(h.title)}（+${h.addedCards} / 更新 ${h.updatedCards}）
          </div>
        `).join('')}
      </div>
    `;
  }

  // ---------- Study Session Overlay Renderer ----------
  function renderSessionOverlay() {
    if (!session) return '';

    // Completed summary screen
    if (session.cursor >= session.queue.length) {
      const totalAns = session.stats.correct + session.stats.wrong;
      const acc = totalAns ? Math.round((session.stats.correct / totalAns) * 100) : 100;
      const mins = Math.max(1, Math.round((Date.now() - session.stats.startedAt) / 60000));
      const touchedCards = session.cardIds.map((id) => state.corpus.cards.find((c) => c.id === id)).filter(Boolean);

      return `
        <div class="session-overlay">
          <div class="session-header">
            <button class="icon-btn" data-action="closeSession">${ICONS.close}</button>
            <div style="font-weight:600;font-size:15px;">本轮训练完成</div>
          </div>
          <div class="session-body">
            <div class="drill-card" style="text-align:center;">
              <div class="badge badge-accent" style="margin-bottom:10px;">SESSION COMPLETE</div>
              <h2 style="font-family:var(--font-serif-zh);font-size:24px;margin:4px 0 8px;">本轮已拿下 ${touchedCards.length} 个表达</h2>
              <p style="font-size:13.5px;color:var(--ink-2);margin:0 0 18px;">记忆曲线已自动更新，遗忘项将按间隔滚动复现。</p>
              <div class="stat-strip">
                <div class="stat-pill"><div class="val" style="color:var(--accent)">${acc}%</div><div class="lbl">正确率</div></div>
                <div class="stat-pill"><div class="val">${session.completedSteps}</div><div class="lbl">多维考察次</div></div>
                <div class="stat-pill"><div class="val">${mins}m</div><div class="lbl">专注用时</div></div>
              </div>
              <div style="text-align:left;margin:16px 0;max-height:240px;overflow-y:auto;">
                ${touchedCards.map((c) => `
                  <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);gap:8px;">
                    <div style="min-width:0;">
                      <div style="font-size:13.5px;font-weight:600;">${esc(c.front_zh)}</div>
                      <div style="font-family:var(--font-serif-en);font-size:14px;color:var(--ink-2);">${esc(primaryVariant(c.back_en))}</div>
                    </div>
                    <span class="mastery-pill state-${esc(c.review.state)}">${stateLabel(c.review.state)}</span>
                  </div>
                `).join('')}
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                <button class="btn-outline" data-action="closeSession">返回首页</button>
                <button class="btn-accent" data-action="startSession" data-scope="${esc(session.scope)}">再来一组</button>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    const item = session.queue[session.cursor];
    const card = currentCard();
    const pct = Math.round((session.cursor / Math.max(1, session.queue.length)) * 100);
    const mode = stepState.mode;

    let drillContent = '';

    // 1. Multiple Choice (语义避坑四选一)
    if (mode === 'choice') {
      const opts = stepState.choiceData.options;
      drillContent = `
        <div class="prompt-zh">${esc(card.front_zh)}</div>
        <div class="prompt-sub">选出最地道、准确的英文表达${card.original_attempt ? '（注意避开中式直译陷阱）' : ''}</div>
        <div class="choice-list">
          ${opts.map((o, idx) => {
            let cls = '';
            let tag = '';
            if (stepState.answered) {
              if (o.isCorrect) { cls = 'correct'; tag = '<span class="badge badge-accent">地道表达</span>'; }
              else if (idx === stepState.selectedChoiceIdx) { cls = 'wrong'; tag = o.isTrap ? '<span class="badge badge-p3">你曾误写</span>' : '<span class="badge badge-p3">误选</span>'; }
              else if (o.isTrap) { tag = '<span class="badge badge-warn">曾误写陷阱</span>'; }
            }
            return `
              <button class="choice-btn ${cls}" ${stepState.answered ? 'disabled' : ''} data-action="pickChoice" data-idx="${idx}">
                <span>${esc(o.text)}</span>
                ${tag}
              </button>
            `;
          }).join('')}
        </div>
        ${stepState.answered ? renderStepReveal(card, false) : ''}
      `;
    }

    // 2. Assemble (词块拼装)
    if (mode === 'assemble') {
      const ad = stepState.assembleData;
      const pickedObjs = stepState.pickedChipIds.map((id) => ad.pool.find((p) => p.id === id)).filter(Boolean);
      const zoneCls = stepState.answered ? (stepState.isCorrect ? 'ok' : 'bad') : '';

      drillContent = `
        <div class="prompt-zh">${esc(card.front_zh)}</div>
        <div class="prompt-sub">按顺序点选词块，拼出完整搭配（内含 1–2 个介词/直译干扰项）</div>
        <div class="assemble-zone ${zoneCls}">
          ${pickedObjs.length
            ? pickedObjs.map((p, idx) => `<button class="word-chip selected" ${stepState.answered ? 'disabled' : ''} data-action="unpickChip" data-pos="${idx}">${esc(p.text)}</button>`).join('')
            : '<span style="color:var(--ink-3);font-size:13px;">点击下方词块开始拼装…</span>'}
        </div>
        <div class="chip-pool">
          ${ad.pool.map((p) => {
            const used = stepState.pickedChipIds.includes(p.id);
            return `<button class="word-chip ${used ? 'used' : ''}" ${stepState.answered ? 'disabled' : ''} data-action="pickChip" data-chip-id="${esc(p.id)}">${esc(p.text)}</button>`;
          }).join('')}
        </div>
        ${!stepState.answered ? `
          <div style="display:grid;grid-template-columns:auto 1fr;gap:10px;">
            <button class="btn-outline" data-action="clearChips">清空</button>
            <button class="btn-primary" data-action="submitAssemble" ${pickedObjs.length ? '' : 'style="opacity:0.45;"'}>核对搭配</button>
          </div>
        ` : renderStepReveal(card, false)}
      `;
    }

    // 3. Cloze (语境填空)
    if (mode === 'cloze') {
      const cd = stepState.clozeData;
      drillContent = `
        <div class="prompt-zh">${esc(card.front_zh)}</div>
        <div class="prompt-sub">在真实语境中补全关键表达（注意词形、介词与单复数）</div>
        <div class="cloze-sentence">
          ${cd.segments.map((seg) => {
            if (seg.type === 'text') return decorateEn(seg.value);
            const val = stepState.clozeValues[seg.index] || '';
            const res = stepState.clozeResults[seg.index];
            const cls = stepState.answered ? (res && res.exact ? 'ok' : 'bad') : '';
            const w = Math.max(95, Math.min(280, seg.answer.length * 9.5));
            return `<input class="cloze-input ${cls}" style="width:${w}px;" data-cloze-idx="${seg.index}" value="${esc(val)}" placeholder="填写表达…" ${stepState.answered ? 'readonly' : ''} autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" />`;
          }).join('')}
        </div>
        ${!stepState.answered ? `
          <div style="display:grid;grid-template-columns:auto 1fr;gap:10px;">
            <button class="btn-outline" data-action="skipCloze">不会，看答案</button>
            <button class="btn-primary" data-action="submitCloze">提交核对</button>
          </div>
        ` : renderStepReveal(card, false)}
      `;
    }

    // 4. Active Recall (纯中文盲默 — 终极检验)
    if (mode === 'recall') {
      const chk = stepState.recallCheck;
      drillContent = `
        <div class="prompt-zh">${esc(card.front_zh)}</div>
        <div class="prompt-sub">纯中文盲默，不给首字母。可键入英文核对拼写，或心中复现后直接揭晓。</div>
        ${!stepState.revealed ? `
          <textarea id="recall-input" class="recall-textarea" placeholder="在此输入英文表达（可选，留空直接点击核对也可以）…" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">${esc(stepState.recallInput)}</textarea>
          <button class="btn-primary" data-action="revealRecall">核对答案</button>
        ` : `
          ${stepState.recallInput.trim() ? `
            <div style="padding:10px 13px;border-radius:12px;background:${chk && chk.exact ? 'var(--accent-soft)' : 'var(--surface-2)'};margin-bottom:10px;">
              <div style="font-size:11.5px;color:var(--ink-3);margin-bottom:3px;">你的默写 · ${chk && chk.exact ? '<strong style="color:var(--accent)">完全精准！</strong>' : (chk && chk.close ? '<strong style="color:var(--warn)">接近，留意细节差异</strong>' : '对照下方标红词')}</div>
              <div style="font-family:var(--font-serif-en);font-size:16.5px;">${esc(stepState.recallInput)}</div>
              ${(chk && !chk.exact && chk.diffTokens && chk.diffTokens.length) ? `
                <div style="font-family:var(--font-serif-en);font-size:14.5px;margin-top:6px;">
                  逐词比对：${chk.diffTokens.map((t) => `<span class="${t.ok ? 'diff-ok' : 'diff-miss'}">${esc(t.expected)}</span>`).join(' ')}
                </div>
              ` : ''}
            </div>
          ` : ''}
          ${renderStepReveal(card, true)}
        `}
      `;
    }

    return `
      <div class="session-overlay">
        <div class="session-header">
          <button class="icon-btn" data-action="closeSession">${ICONS.close}</button>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
          <div style="font-size:12.5px;font-weight:600;color:var(--ink-2);min-width:44px;text-align:right;">${session.cursor + 1}/${session.queue.length}</div>
        </div>
        <div class="session-body">
          <div class="drill-card">
            <div class="drill-mode-bar">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span class="badge badge-p${card.priority || 2}">${esc(card.id)} · P${card.priority || 2}</span>
                <span class="badge ${item.isRetry ? 'badge-warn' : 'badge-muted'}">${item.isRetry ? '错项回炉 · ' : ''}${modeLabel(mode)}</span>
              </div>
              <div class="pass-dots" title="本卡多维进度">
                ${Array.from({ length: item.totalPasses }).map((_, i) => `<span class="pass-dot ${i < item.passIndex ? 'done' : (i === item.passIndex ? 'current' : '')}"></span>`).join('')}
              </div>
            </div>
            ${drillContent}
          </div>
        </div>
      </div>
    `;
  }

  function renderStepReveal(card, isRecallMode) {
    return `
      <div class="reveal-box">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <span style="font-size:12px;font-weight:600;color:${isRecallMode ? 'var(--ink-3)' : (stepState.isCorrect ? 'var(--accent)' : 'var(--danger)')};">
            ${isRecallMode ? '地道标准表达' : (stepState.isCorrect ? '✓ 回答准确' : '✕ 稍有偏差 · 已安排本轮滚动重测')}
          </span>
          <div style="display:flex;gap:6px;">
            <button class="icon-btn" style="width:30px;height:30px;" data-action="speak" data-text="${esc(primaryVariant(card.back_en))}">${ICONS.sound}</button>
            <button class="icon-btn" style="width:30px;height:30px;color:${card.review.starred ? 'var(--warn)' : 'var(--ink-3)'}" data-action="toggleStar" data-id="${esc(card.id)}">${card.review.starred ? ICONS.starFilled : ICONS.star}</button>
          </div>
        </div>

        <div class="answer-en-big">
          <span>${decorateEn(card.back_en)}</span>
        </div>

        ${card.original_attempt ? `<div class="lib-wrong" style="margin-top:8px;">原错表达：${esc(card.original_attempt)}</div>` : ''}
        ${card.transfer_example_en ? `
          <div class="lib-example" style="margin-top:10px;display:flex;justify-content:space-between;gap:8px;align-items:flex-start;">
            <span><strong>迁移例句：</strong>${decorateEn(card.transfer_example_en)}</span>
            <button class="icon-btn" style="width:26px;height:26px;flex-shrink:0;" data-action="speak" data-text="${esc(card.transfer_example_en)}">${ICONS.sound}</button>
          </div>
        ` : ''}
        ${card.explanation_zh ? `<div class="lib-explain" style="margin-top:8px;">${esc(card.explanation_zh)}</div>` : ''}

        ${isRecallMode ? `
          <div class="rating-grid">
            <button class="rate-btn rate-again" data-action="rateRecall" data-rating="1">
              <span class="r-lbl">重来</span><span class="r-sub">本轮回炉</span>
            </button>
            <button class="rate-btn rate-hard" data-action="rateRecall" data-rating="2">
              <span class="r-lbl">模糊</span><span class="r-sub">1天内复测</span>
            </button>
            <button class="rate-btn rate-good" data-action="rateRecall" data-rating="3">
              <span class="r-lbl">复现</span><span class="r-sub">滚动推进</span>
            </button>
            <button class="rate-btn rate-easy" data-action="rateRecall" data-rating="4">
              <span class="r-lbl">已迁移</span><span class="r-sub">长间隔巩固</span>
            </button>
          </div>
        ` : `
          <button class="btn-primary" style="margin-top:16px;" data-action="nextStep">继续下一题 →</button>
        `}
      </div>
    `;
  }

  function renderGlossaryPopover() {
    if (!activeGlossary) return '';
    const g = activeGlossary;
    return `
      <div class="gloss-popover" id="gloss-popover">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <div style="display:flex;align-items:baseline;gap:8px;">
            <span style="font-family:var(--font-serif-en);font-size:20px;font-weight:700;">${esc(g.word)}</span>
            <span style="font-size:13px;color:var(--ink-2);">${esc(g.ipa)}</span>
            <span class="badge badge-accent">${esc(g.pos || '超纲词')}</span>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="icon-btn" style="width:28px;height:28px;" data-action="speak" data-text="${esc(g.word)}">${ICONS.sound}</button>
            <button class="icon-btn" style="width:28px;height:28px;" data-action="closeGlossary">${ICONS.close}</button>
          </div>
        </div>
        <div style="font-size:14.5px;line-height:1.5;">
          <strong style="color:var(--accent);">${esc(g.primary)}</strong>${g.others && g.others.length ? `；${esc(g.others.join('，'))}` : ''}
        </div>
      </div>
    `;
  }

  function renderModal() {
    if (!activeModal) return '';
    if (activeModal === 'pasteJson') {
      return `
        <div class="modal-backdrop" data-action="closeModalBackdrop">
          <div class="modal-sheet" onclick="event.stopPropagation()">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <h3 style="margin:0;font-size:17px;">粘贴 ChatGPT 语料 JSON</h3>
              <button class="icon-btn" data-action="closeModal">${ICONS.close}</button>
            </div>
            <label class="field-label">将 ChatGPT 生成的最新 JSON 完整粘贴到下方：</label>
            <textarea id="paste-json-area" class="field-textarea" style="min-height:180px;font-family:monospace;font-size:12px;" placeholder='{"schema_version":"1.0","cards":[...]}'></textarea>
            <button class="btn-accent" style="margin-top:14px;" data-action="submitPasteJson">解析并增量合并</button>
          </div>
        </div>
      `;
    }
    if (activeModal === 'addCard') {
      return `
        <div class="modal-backdrop" data-action="closeModalBackdrop">
          <div class="modal-sheet" onclick="event.stopPropagation()">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <h3 style="margin:0;font-size:17px;">手动录入新词块</h3>
              <button class="icon-btn" data-action="closeModal">${ICONS.close}</button>
            </div>
            <label class="field-label">中文提示（必填）</label>
            <input id="add-front-zh" class="field-input" placeholder="例如：在……之间取得平衡" />
            <label class="field-label">地道英文表达（必填，多译法可用 / 分隔）</label>
            <input id="add-back-en" class="field-input" placeholder="例如：strike a balance between A and B" />
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
              <div>
                <label class="field-label">分类</label>
                <select id="add-category" class="field-select">
                  <option value="phrase">短语语块</option>
                  <option value="sentence">整句框架</option>
                  <option value="word">重点单词</option>
                </select>
              </div>
              <div>
                <label class="field-label">优先级</label>
                <select id="add-priority" class="field-select">
                  <option value="3">P3 最高（高频/错题）</option>
                  <option value="2">P2 常规</option>
                  <option value="1">P1 扩展</option>
                </select>
              </div>
            </div>
            <label class="field-label">曾误写的中式表达（选填，用于四选一避坑）</label>
            <input id="add-original" class="field-input" placeholder="例如：reach the balance" />
            <label class="field-label">跨题材迁移例句（选填）</label>
            <input id="add-example" class="field-input" placeholder="例如：We must strike a balance between efficiency and fairness." />
            <label class="field-label">用法与纠错笔记（选填）</label>
            <input id="add-explain" class="field-input" placeholder="例如：固定搭配 strike a balance，泛指用 a。" />
            <button class="btn-accent" style="margin-top:16px;" data-action="submitAddCard">保存到语料库</button>
          </div>
        </div>
      `;
    }
    return '';
  }

  function render() {
    applyTheme();
    const app = document.getElementById('app');
    let mainHtml = '';
    if (activeTab === 'today') mainHtml = renderTodayTab();
    else if (activeTab === 'library') mainHtml = renderLibraryTab();
    else if (activeTab === 'essays') mainHtml = renderEssaysTab();
    else if (activeTab === 'stats') mainHtml = renderStatsTab();
    else if (activeTab === 'manage') mainHtml = renderManageTab();

    app.innerHTML = `
      <main class="app-container">${mainHtml}</main>
      <nav class="tab-bar">
        ${[
          ['today', '今日'],
          ['library', '词句库'],
          ['essays', '范文'],
          ['stats', '统计'],
          ['manage', '语料']
        ].map(([k, lbl]) => `
          <button class="tab-btn ${activeTab === k ? 'active' : ''}" data-action="switchTab" data-tab="${k}">
            ${ICONS[k]}
            <span>${lbl}</span>
          </button>
        `).join('')}
      </nav>
      ${renderSessionOverlay()}
      ${renderGlossaryPopover()}
      ${renderModal()}
    `;

    bindDynamicInputs();
  }

  function bindDynamicInputs() {
    const searchInput = document.getElementById('lib-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        libQuery = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const next = document.getElementById('lib-search-input');
        if (next) { next.focus(); next.setSelectionRange(pos, pos); }
      });
    }

    const recallInput = document.getElementById('recall-input');
    if (recallInput) {
      recallInput.addEventListener('input', (e) => {
        if (stepState) stepState.recallInput = e.target.value;
      });
    }

    document.querySelectorAll('.cloze-input').forEach((inp) => {
      inp.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.clozeIdx);
        if (stepState && stepState.clozeValues) stepState.clozeValues[idx] = e.target.value;
      });
    });

    // File imports
    ['import-file-input', 'import-backup-input'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const parsed = JSON.parse(String(reader.result));
            const res = mergeImportedJSON(state, parsed);
            showToast(res.kind === 'backup'
              ? `跨设备进度已合并：新增 ${res.addedCards} 卡，同步 ${res.updatedCards} 条进度`
              : `ChatGPT 语料已合并：新增 ${res.addedCards} 卡，保留 ${res.updatedCards} 卡进度`);
            render();
          } catch (err) {
            showToast('导入失败：' + (err.message || 'JSON 格式错误'));
          }
        };
        reader.readAsText(file, 'utf-8');
      });
    });

    // Settings selects & checkboxes
    document.querySelectorAll('[data-setting]').forEach((el) => {
      el.addEventListener('change', (e) => {
        const key = e.target.dataset.setting;
        let val = e.target.value;
        if (key === 'dailyNewLimit') val = Number(val);
        state.settings[key] = val;
        saveState(state);
        showToast('偏好设置已保存');
        render();
      });
    });

    document.querySelectorAll('[data-setting-bool]').forEach((el) => {
      el.addEventListener('change', (e) => {
        const key = e.target.dataset.settingBool;
        state.settings[key] = e.target.checked;
        saveState(state);
        render();
      });
    });
  }

  // ---------- Global Click Delegation ----------
  document.addEventListener('click', (e) => {
    // 1. Glossary word tap
    const glossEl = e.target.closest('[data-gloss]');
    if (glossEl) {
      e.stopPropagation();
      const key = glossEl.dataset.gloss;
      activeGlossary = state.glossary[key] || lookupGlossary(key);
      render();
      return;
    }

    // 2. Action buttons
    const btn = e.target.closest('[data-action]');
    if (!btn) {
      if (activeGlossary && !e.target.closest('#gloss-popover')) {
        activeGlossary = null;
        render();
      }
      return;
    }

    const action = btn.dataset.action;
    if (action === 'switchTab') {
      activeTab = btn.dataset.tab;
      activeGlossary = null;
      window.scrollTo(0, 0);
      render();
    } else if (action === 'cycleTheme') {
      const order = ['light', 'dark', 'system'];
      const cur = order.indexOf(state.settings.theme || 'system');
      state.settings.theme = order[(cur + 1) % order.length];
      saveState(state);
      showToast(`主题：${{ light: '浅色', dark: '深色', system: '跟随系统' }[state.settings.theme]}`);
      render();
    } else if (action === 'nextDiag') {
      diagIndex++;
      render();
    } else if (action === 'startSession') {
      startSession(btn.dataset.scope);
    } else if (action === 'closeSession') {
      session = null;
      stepState = null;
      render();
    } else if (action === 'speak') {
      e.stopPropagation();
      speak(btn.dataset.text);
    } else if (action === 'toggleStar') {
      e.stopPropagation();
      const c = state.corpus.cards.find((x) => x.id === btn.dataset.id);
      if (c) {
        c.review.starred = !c.review.starred;
        saveState(state);
        showToast(c.review.starred ? '已加入重点收藏' : '已取消收藏');
        render();
      }
    } else if (action === 'setLibTab') {
      libSubTab = btn.dataset.tab;
      render();
    } else if (action === 'setLibFilter') {
      libFilter = btn.dataset.filter;
      render();
    } else if (action === 'toggleMaskEn') {
      libMaskEn = !libMaskEn;
      libUnmaskedIds.clear();
      render();
    } else if (action === 'unmaskCard') {
      libUnmaskedIds.add(btn.dataset.id);
      render();
    } else if (action === 'selectEssay') {
      selectedEssayId = btn.dataset.id;
      reciteRevealed.clear();
      render();
    } else if (action === 'setEssayMode') {
      essayViewMode = btn.dataset.mode;
      render();
    } else if (action === 'toggleReciteSent') {
      const k = btn.dataset.key;
      if (reciteRevealed.has(k)) reciteRevealed.delete(k);
      else reciteRevealed.add(k);
      render();
    } else if (action === 'toggleAllRecite') {
      const cnt = Number(btn.dataset.count) || 0;
      if (reciteRevealed.size >= cnt) {
        reciteRevealed.clear();
      } else {
        for (let i = 0; i < cnt; i++) reciteRevealed.add(`${selectedEssayId}_${i}`);
      }
      render();
    } else if (action === 'pickChoice') {
      if (!stepState || stepState.answered) return;
      const idx = Number(btn.dataset.idx);
      stepState.selectedChoiceIdx = idx;
      const chosen = stepState.choiceData.options[idx];
      handleNonRecallOutcome(Boolean(chosen && chosen.isCorrect));
    } else if (action === 'pickChip') {
      if (!stepState || stepState.answered) return;
      stepState.pickedChipIds.push(btn.dataset.chipId);
      render();
    } else if (action === 'unpickChip') {
      if (!stepState || stepState.answered) return;
      const pos = Number(btn.dataset.pos);
      stepState.pickedChipIds.splice(pos, 1);
      render();
    } else if (action === 'clearChips') {
      if (!stepState || stepState.answered) return;
      stepState.pickedChipIds = [];
      render();
    } else if (action === 'submitAssemble') {
      if (!stepState || stepState.answered || !stepState.pickedChipIds.length) return;
      const ad = stepState.assembleData;
      const built = stepState.pickedChipIds.map((id) => ad.pool.find((p) => p.id === id)?.text || '').join(' ');
      const ok = checkTypedAnswer(built, ad.targetText).exact;
      handleNonRecallOutcome(ok);
    } else if (action === 'submitCloze') {
      if (!stepState || stepState.answered) return;
      const cd = stepState.clozeData;
      stepState.clozeResults = cd.blanks.map((ans, idx) => checkTypedAnswer(stepState.clozeValues[idx] || '', ans));
      const allOk = stepState.clozeResults.every((r) => r.exact);
      handleNonRecallOutcome(allOk);
    } else if (action === 'skipCloze') {
      if (!stepState || stepState.answered) return;
      stepState.clozeResults = stepState.clozeData.blanks.map(() => ({ exact: false }));
      handleNonRecallOutcome(false);
    } else if (action === 'revealRecall') {
      if (!stepState) return;
      const card = currentCard();
      stepState.revealed = true;
      if (stepState.recallInput.trim()) {
        stepState.recallCheck = checkTypedAnswer(stepState.recallInput, card.back_en);
      }
      render();
    } else if (action === 'rateRecall') {
      handleRecallRating(Number(btn.dataset.rating));
    } else if (action === 'nextStep') {
      advanceAfterStep();
    } else if (action === 'closeGlossary') {
      activeGlossary = null;
      render();
    } else if (action === 'openModal') {
      activeModal = btn.dataset.modal;
      render();
    } else if (action === 'closeModal' || action === 'closeModalBackdrop') {
      activeModal = null;
      render();
    } else if (action === 'submitPasteJson') {
      const area = document.getElementById('paste-json-area');
      try {
        const parsed = JSON.parse(area.value.trim());
        const res = mergeImportedJSON(state, parsed);
        activeModal = null;
        showToast(`合并成功：新增 ${res.addedCards} 张，保留 ${res.updatedCards} 张进度`);
        render();
      } catch (err) {
        showToast('JSON 解析失败：' + (err.message || '请检查是否复制完整'));
      }
    } else if (action === 'submitAddCard') {
      const zh = document.getElementById('add-front-zh')?.value || '';
      const en = document.getElementById('add-back-en')?.value || '';
      if (!zh.trim() || !en.trim()) {
        showToast('请填写中文提示和英文表达');
        return;
      }
      const cat = document.getElementById('add-category')?.value || 'phrase';
      const orig = document.getElementById('add-original')?.value || '';
      const created = addManualCard(state, {
        front_zh: zh,
        back_en: en,
        category: cat,
        type: cat === 'sentence' ? 'sentence' : (orig.trim() ? 'correction' : 'chunk'),
        priority: Number(document.getElementById('add-priority')?.value || 3),
        original_attempt: orig,
        transfer_example_en: document.getElementById('add-example')?.value || '',
        explanation_zh: document.getElementById('add-explain')?.value || ''
      });
      activeModal = null;
      showToast(`已添加卡片 ${created.id}`);
      render();
    } else if (action === 'exportBackup') {
      const filename = `语块实验室备份_${todayStr()}.json`;
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const file = new File([blob], filename, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: filename }).catch(() => {});
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast(`已导出 ${filename}`);
      }
    } else if (action === 'copyChatGPTFeedback') {
      const text = buildChatGPTFeedbackPrompt(state);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => {
          showToast('已复制薄弱点摘要，可直接发给 ChatGPT');
        }).catch(() => showToast('复制失败，请检查剪贴板权限'));
      } else {
        showToast('当前环境不支持自动复制');
      }
    } else if (action === 'resetAll') {
      if (window.confirm('确认重置所有背诵进度与打卡记录？（语料库本身不会丢失，建议先导出备份）')) {
        state = createInitialState();
        saveState(state);
        showToast('本地进度已重置');
        render();
      }
    }
  });

  // Keyboard shortcuts for iPad / Mac
  document.addEventListener('keydown', (e) => {
    if (!session || activeModal) return;
    const tag = (e.target && e.target.tagName) || '';
    const inField = tag === 'INPUT' || tag === 'TEXTAREA';

    if (e.key === 'Escape') {
      session = null; stepState = null; render(); return;
    }
    if (!stepState) return;

    if (stepState.mode === 'choice' && !stepState.answered && ['1', '2', '3', '4'].includes(e.key)) {
      const idx = Number(e.key) - 1;
      if (idx < stepState.choiceData.options.length) {
        stepState.selectedChoiceIdx = idx;
        handleNonRecallOutcome(Boolean(stepState.choiceData.options[idx].isCorrect));
      }
    } else if (stepState.mode === 'recall' && stepState.revealed && !inField && ['1', '2', '3', '4'].includes(e.key)) {
      handleRecallRating(Number(e.key));
    } else if (e.key === 'Enter' && !e.shiftKey) {
      if (stepState.mode === 'cloze' && !stepState.answered) {
        e.preventDefault();
        document.querySelector('[data-action="submitCloze"]')?.click();
      } else if (stepState.answered && stepState.mode !== 'recall') {
        e.preventDefault();
        advanceAfterStep();
      }
    }
  });

  // Listen for OS theme changes
  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (state.settings.theme === 'system') applyTheme();
    });
  }

  render();
})();
