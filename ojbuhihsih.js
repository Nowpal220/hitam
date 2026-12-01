(function () {
  if (window.__chessmintpro_loaded) return;
  window.__chessmintpro_loaded = true;

  // ── CONSTANTS ────────────────────────────────────────────────────────────────
  const SAFE_MIN = 1200, SAFE_MAX = 6500, COOLDOWN = 1100;
  const FULL_MIN_DELAY = 450, FULL_MAX_DELAY = 850, FULL_COOLDOWN = 250;
  const ELO_MIN = 100, ELO_MAX = 3600;
  const ARROW_APPEAR_DELAY = 140;
  const FILES = ['a','b','c','d','e','f','g','h'];
  const FILE_MAP = {a:1,b:2,c:3,d:4,e:5,f:6,g:7,h:8};
  const PIECE_VAL = {p:1,n:3,b:3.2,r:5,q:9,k:20};

  const PACE = {
    fast:   {label:'Fast',  min:1200,max:1900,hop:70, jitter:20, jScale:0.04},
    medium: {label:'Mid',   min:1600,max:3200,hop:90, jitter:35, jScale:0.06},
    human:  {label:'Human', min:2200,max:4800,hop:115,jitter:50, jScale:0.08},
  };

  const PROFILES = {
    human:     { label:'Human Priority', tag:'SUPER SAFE' },
    stockfish: { label:'Stockfish',      tag:'ELO ENGINE' },
    full:      { label:'Full Mode',      tag:'MAX 3600'   },
  };

  const CFG = {
    profile: 'human',
    elo: 1800,
    depth: 12,
    movetime: 800,
    multiPV: 3,
    autoMove: false,
    pace: 'medium',
    antiBlunder: true,
    showEnemy: true,
    delayMin: 1600,
    delayMax: 3200,
    missLevel: 4,
    mateRush: false,
  };

  // ── MATE RUSH STATE ──────────────────────────────────────────────────────────
  let mateRushActive = false;
  let mateRushLine = [];
  let mateRushIdx = 0;
  let mateRushTmr = null;
  let mateRushSearching = false;
  let latestBestText = '—';

  // ── TOAST ────────────────────────────────────────────────────────────────────
  let lastToastMsg = '';
  let lastToastAt = 0;

  function showToast(msg, type = 'info', duration = 2600) {
    const now = Date.now();
    if (msg === lastToastMsg && now - lastToastAt < 2500) return;
    lastToastMsg = msg;
    lastToastAt = now;

    const root = document.body || document.documentElement;
    if (!root) return;

    let container = document.getElementById('cm-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'cm-toast-container';
      container.style.cssText = `
        position:fixed;bottom:76px;left:50%;transform:translateX(-50%);
        z-index:2147483645;display:flex;flex-direction:column;
        align-items:center;gap:5px;pointer-events:none;width:max-content;max-width:92vw
      `;
      root.appendChild(container);
    }

    while (container.children.length >= 2) {
      container.firstElementChild.remove();
    }

    const colors = {
      blunder:    { bg:'#3d0f0f', border:'#7f1d1d', text:'#fca5a5', dot:'#ef4444', label:'BLUNDER' },
      mistake:    { bg:'#2d1a06', border:'#78350f', text:'#fcd34d', dot:'#f59e0b', label:'MISTAKE' },
      inaccuracy: { bg:'#1a1a06', border:'#3d3d0a', text:'#fde68a', dot:'#eab308', label:'INACCURACY' },
      good:       { bg:'#06201a', border:'#065f46', text:'#6ee7b7', dot:'#10b981', label:'GOOD MOVE' },
      best:       { bg:'#0a1a2e', border:'#1e3a5f', text:'#93c5fd', dot:'#3b82f6', label:'BEST MOVE' },
      mate:       { bg:'#1a0a2e', border:'#4c1d95', text:'#c4b5fd', dot:'#8b5cf6', label:'CHECKMATE' },
      info:       { bg:'#111117', border:'rgba(255,255,255,.1)', text:'#a1a1aa', dot:'#52525b', label:'' },
      rush:       { bg:'#1a0a0a', border:'#7f1d1d', text:'#fca5a5', dot:'#ef4444', label:'MATE RUSH' },
    };

    const c = colors[type] || colors.info;
    const toast = document.createElement('div');
    toast.style.cssText = `
      background:${c.bg};border:1px solid ${c.border};
      border-radius:9px;padding:6px 12px;
      font-family:system-ui,-apple-system,sans-serif;
      font-size:11px;color:${c.text};
      display:flex;align-items:center;gap:7px;
      box-shadow:0 8px 24px rgba(0,0,0,.7);
      pointer-events:none;
      white-space:nowrap;
      will-change:transform,opacity;
    `;

    const dot = document.createElement('span');
    dot.style.cssText = `width:6px;height:6px;border-radius:50%;background:${c.dot};flex-shrink:0`;
    toast.appendChild(dot);

    if (c.label) {
      const lbl = document.createElement('span');
      lbl.style.cssText = `font-size:9px;font-weight:700;letter-spacing:.7px;color:${c.dot};opacity:.9`;
      lbl.textContent = c.label;
      toast.appendChild(lbl);

      const sep = document.createElement('span');
      sep.style.cssText = `color:rgba(255,255,255,.15);font-size:10px`;
      sep.textContent = '|';
      toast.appendChild(sep);
    }

    const txt = document.createElement('span');
    txt.style.fontWeight = '500';
    txt.textContent = msg;
    toast.appendChild(txt);

    container.appendChild(toast);

    setTimeout(() => {
      toast.remove();
    }, duration);
  }

  function classifyEnemyMove(scoreBefore, scoreAfter, isMate, mateIn) {
    if (isMate && mateIn < 0) return 'mate';
    const drop = scoreBefore - scoreAfter;
    if (drop > 1.5) return 'good';
    if (drop > 0.5) return 'inaccuracy';
    const gain = scoreAfter - scoreBefore;
    if (gain > 2.5) return 'blunder';
    if (gain > 1.2) return 'mistake';
    if (gain > 0.4) return 'inaccuracy';
    return 'good';
  }

  function evalLabel(score, isMate, mateIn) {
    if (isMate) return mateIn > 0 ? `M${mateIn}` : `-M${Math.abs(mateIn)}`;
    if (score > 900) return 'M#';
    if (score < -900) return '-M#';
    return (score >= 0 ? '+' : '') + score.toFixed(2);
  }

  // ── DOM HELPERS ──────────────────────────────────────────────────────────────
  function getBoard() {
    return document.querySelector('wc-chess-board') || document.querySelector('chess-board') || null;
  }

  function queryPieces(board) {
    if (!board) return [];
    const list = Array.from(board.querySelectorAll('.piece'));
    if (list.length > 0) return list;
    if (board.shadowRoot) return Array.from(board.shadowRoot.querySelectorAll('.piece'));
    return [];
  }

  function findPieceAt(board, fileNum, rankNum) {
    if (!board) return null;
    const sel = `.piece.square-${fileNum}${rankNum}`;
    const el = board.querySelector(sel) || (board.shadowRoot ? board.shadowRoot.querySelector(sel) : null);
    if (el) return el;
    return queryPieces(board).find(p => Array.from(p.classList || []).includes(`square-${fileNum}${rankNum}`)) || null;
  }

  // ── ELO HELPERS ──────────────────────────────────────────────────────────────
  function clampElo(val) {
    const n = parseInt(val, 10);
    if (isNaN(n)) return CFG.elo;
    return Math.max(ELO_MIN, Math.min(ELO_MAX, n));
  }

  function getActiveElo() {
    return (CFG.profile === 'full' || mateRushActive) ? ELO_MAX : clampElo(CFG.elo);
  }

  function getEloTierLabel(elo) {
    if (elo < 600)  return 'Beginner';
    if (elo < 1100) return 'Casual';
    if (elo < 1500) return 'Club';
    if (elo < 2000) return 'Tournament';
    if (elo < 2400) return 'Master';
    if (elo < 2850) return 'Grandmaster';
    if (elo < 3300) return 'Super GM';
    return 'Engine God';
  }

  function applyEloToEngine() {
    if (!engine) return;
    const elo = getActiveElo();
    try {
      if (mateRushActive || elo >= 3200) {
        engine.postMessage('setoption name UCI_LimitStrength value false');
        engine.postMessage('setoption name Skill Level value 20');
      } else {
        const uciElo = Math.max(1320, Math.min(3190, elo));
        const skill = Math.max(0, Math.min(20, Math.round(((elo - ELO_MIN) / (3200 - ELO_MIN)) * 20)));
        engine.postMessage('setoption name UCI_LimitStrength value true');
        engine.postMessage(`setoption name UCI_Elo value ${uciElo}`);
        engine.postMessage(`setoption name Skill Level value ${skill}`);
      }
    } catch (e) {}
  }

  // ── ENGINE ───────────────────────────────────────────────────────────────────
  const SF = [
    '/bundles/app/js/vendor/jschessengine/stockfish.asm.1abfa10c.js',
    '/bundles/app/js/vendor/jschessengine/stockfish.js',
    '/bundles/app/js/vendor/jschessengine/stockfish.asm.js',
    'https://cdnjs.cloudflare.com/ajax/libs/stockfish.js/10.0.2/stockfish.js',
  ];

  let engine = null;
  let modeStream = 'idle';
  let streamStartedAt = 0;
  let bTok = 0, bFen = '', bLines = {}, bResult = null;
  let eTok = 0, eFen = '', eLines = {}, lastEnemyMoves = [], lastEnemyBoardKey = '', enemyAnalyzedForBoard = '';
  let prevBestScoreForUs = null;
  let recentChecks = new Map();
  let movesSinceSlip = 4;
  let watchdog = null, enemyWatchdog = null, enemyTmr = null, moveTmr = null, retryTmr = null, arrowTmr = null, bestAppearTmr = null;
  let lastExec = 0, autoMovePending = false, lastMovedBoard = '';
  let lockedBoardHash = '', lockedTurn = '';
  let prevMyTurn = null;

  async function tryBlobWorkerFromUrl(url) {
    try {
      const resolved = new URL(url, location.href).href;
      const res = await fetch(resolved, { credentials: 'same-origin' });
      if (!res.ok) return null;
      const src = await res.text();
      if (!src || src.length < 200) return null;
      const blob = new Blob([src], { type: 'application/javascript' });
      const blobUrl = URL.createObjectURL(blob);
      const w = new Worker(blobUrl);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
      return w;
    } catch (e) { return null; }
  }

  async function initEngine() {
    for (const url of SF) {
      try {
        const w = await tryBlobWorkerFromUrl(url);
        if (!w) continue;
        w.onmessage = onMsg;
        w.onerror = () => {
          modeStream = 'idle';
          if (engine === w) { engine = null; setStatus('Fallback taktis aktif'); }
        };
        engine = w;
        w.postMessage('uci');
        w.postMessage('setoption name Threads value 2');
        w.postMessage('setoption name Hash value 32');
        applyEloToEngine();
        log('Engine loaded: ' + url);
        return;
      } catch (e) {}
    }
    engine = null;
    setStatus('Ready (Fallback taktis)');
  }

  function clampDelay() {
    CFG.delayMin = Math.max(SAFE_MIN, Math.min(SAFE_MAX, CFG.delayMin));
    CFG.delayMax = Math.max(CFG.delayMin + 300, Math.min(SAFE_MAX, CFG.delayMax));
  }

  function safeDelay() {
    if (mateRushActive) return 260 + Math.random() * 140;
    if (CFG.profile === 'full') {
      const raw = FULL_MIN_DELAY + Math.random() * (FULL_MAX_DELAY - FULL_MIN_DELAY);
      const cool = Math.max(0, FULL_COOLDOWN - (Date.now() - lastExec));
      return Math.round(raw + cool);
    }
    clampDelay();
    const lo = CFG.delayMin, hi = Math.max(lo + 300, CFG.delayMax);
    const raw = lo + Math.random() * (hi - lo);
    const cool = Math.max(0, COOLDOWN - (Date.now() - lastExec));
    return Math.round(raw + cool);
  }

  function getEffectiveEngineParams() {
    if (mateRushActive) {
      return { depth: 18, movetime: 750, multiPV: 1 };
    }
    const elo = getActiveElo();
    const eloNorm = (elo - ELO_MIN) / (ELO_MAX - ELO_MIN);
    if (CFG.profile === 'full') {
      return { depth: Math.max(CFG.depth, 16), movetime: Math.min(Math.max(CFG.movetime, 300), 450), multiPV: Math.max(CFG.multiPV, 5) };
    }
    const eloDepth = Math.max(2, Math.round(2 + eloNorm * 16));
    const eloTime = Math.max(120, Math.round(140 + eloNorm * 1200));
    if (CFG.profile === 'human') {
      return {
        depth: Math.max(3, Math.min(18, Math.round(CFG.depth * 0.4 + eloDepth * 0.6))),
        movetime: Math.max(200, Math.round(CFG.movetime * 0.4 + eloTime * 0.6)),
        multiPV: Math.max(CFG.multiPV, 5),
      };
    }
    return {
      depth: Math.max(2, Math.min(18, Math.round(CFG.depth * 0.35 + eloDepth * 0.65))),
      movetime: Math.max(140, Math.round(CFG.movetime * 0.35 + eloTime * 0.65)),
      multiPV: elo < 1320 ? Math.max(CFG.multiPV, 5) : CFG.multiPV,
    };
  }

  function armWatchdog(tok, fen) {
    clearTimeout(watchdog);
    const ep = getEffectiveEngineParams();
    const waitMs = mateRushActive ? ep.movetime + 650
      : CFG.profile === 'full' ? Math.max(850, ep.movetime + 400)
      : Math.max(1300, ep.movetime + 700);
    watchdog = setTimeout(() => {
      if (tok !== bTok || !running) return;
      if (modeStream === 'best') modeStream = 'idle';
      mateRushSearching = false;
      const f = getFen();
      if (!f || !isMyTurn(f)) return;
      const fb = fallbackMove(fen || f);
      if (fb) handleBest(fb, { score: 0, depth: 1 }, tok, fen || f);
    }, waitMs);
  }

  function armEnemyWatchdog(tok, fenSnap) {
    clearTimeout(enemyWatchdog);
    enemyWatchdog = setTimeout(() => {
      if (tok !== eTok || !running || !CFG.showEnemy) return;
      if (modeStream === 'enemy') modeStream = 'idle';
      const f = getFen() || fenSnap;
      const fbList = fallbackEnemyMoves(f);
      handleEnemy(fbList, tok, f);
    }, 650);
  }

  function extractMove(msg) {
    const m = msg.match(/\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?)/i)
           || msg.match(/\bcurrmove\s+([a-h][1-8][a-h][1-8][qrbn]?)/i);
    return m ? m[1].toLowerCase() : null;
  }

  function onMsg(e) {
    const msg = typeof e.data === 'string' ? e.data : '';
    if (!running) return;

    if (msg.startsWith('bestmove')) {
      const mv = (msg.split(/\s+/)[1] || '').toLowerCase();
      if (modeStream === 'best') {
        clearTimeout(watchdog);
        const tok = bTok, fSnap = bFen;
        const lines = Object.values(bLines).filter(l => l && l.move);
        bLines = {};
        modeStream = 'idle';
        mateRushSearching = false;
        if (tok !== bTok || !running) return;
        const curFen = getFen();
        if (!curFen || !isMyTurn(curFen)) { clearArrows('best'); bResult = null; return; }

        if (mateRushActive && lines.length) {
          const top = lines[0];
          if (top.isMate && top.mateIn > 0) {
            handleMateRushLine(top, tok, fSnap || curFen);
            return;
          }
        }

        if (!mv || mv === '(none)') {
          const fb = fallbackMove(fSnap || curFen);
          if (fb) handleBest(fb, { score: 0, depth: 1 }, tok, fSnap || curFen);
          return;
        }
        selectMove(lines, mv, tok, fSnap || curFen);
      } else if (modeStream === 'enemy') {
        clearTimeout(enemyWatchdog);
        const tok = eTok, fSnap = eFen;
        const lines = Object.values(eLines).filter(l => l && l.move);
        eLines = {};
        modeStream = 'idle';
        if (tok !== eTok || !running || !CFG.showEnemy) return;
        const merged = lines.length ? lines
          : (mv && mv !== '(none)' ? [{ move: mv, score: 0, depth: 1 }] : fallbackEnemyMoves(fSnap));
        handleEnemy(merged, tok, fSnap);
      }
      return;
    }

    if (msg.startsWith('info')) {
      const pvM = msg.match(/\bmultipv\s+(\d+)/);
      const mv = extractMove(msg);
      const scM = msg.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
      const dpM = msg.match(/\bdepth\s+(\d+)/);
      const pvLine = msg.match(/\bpv\s+((?:[a-h][1-8][a-h][1-8][qrbn]?\s*)+)/i);
      if (!mv) return;
      const idx = pvM ? parseInt(pvM[1], 10) : 1;
      let score = 0, isMate = false, mateIn = 0;
      if (scM) {
        if (scM[1] === 'mate') {
          isMate = true;
          mateIn = parseInt(scM[2], 10);
          score = mateIn > 0 ? 999 - Math.min(mateIn, 50) : -999 - Math.min(Math.abs(mateIn), 50);
        } else {
          score = parseInt(scM[2], 10) / 100;
        }
      }
      const depth = dpM ? parseInt(dpM[1], 10) : 0;
      const pvMoves = pvLine ? pvLine[1].trim().split(/\s+/) : [mv];
      const entry = { move: mv, score, depth, isMate, mateIn, pvMoves };
      if (modeStream === 'best') {
        bLines[idx] = entry;
        if (idx === 1 && isMyTurn(getFen())) {
          updateEval(entry.score, entry.isMate, entry.mateIn);
          updateMiniSummary(entry.move, entry.score, entry.isMate, entry.mateIn);
        }
      } else if (modeStream === 'enemy') {
        eLines[idx] = entry;
      }
    }
  }

  // ── MATE RUSH CORE ───────────────────────────────────────────────────────────
  function handleMateRushLine(topLine, tok, fenSnap) {
    if (!mateRushActive || !running) return;
    const pv = Array.isArray(topLine.pvMoves) && topLine.pvMoves.length
      ? topLine.pvMoves
      : (topLine.move ? [topLine.move] : []);
    if (!pv.length) return;

    mateRushLine = pv;
    mateRushIdx = 0;
    const matIn = topLine.mateIn;
    showToast(`Forced mate in ${matIn} — executing sequence`, 'rush', 2600);
    setStatus(`MATE RUSH: M${matIn} — eksekusi...`);
    updateMateRushButton(true, matIn);
    executeMateRushStep(fenSnap);
  }

  function executeMateRushStep(fenSnap) {
    if (!mateRushActive || !running) return;

    const curFen = getFen();
    if (!curFen) {
      clearTimeout(mateRushTmr);
      mateRushTmr = setTimeout(() => executeMateRushStep(fenSnap), 300);
      return;
    }

    if (!isMyTurn(curFen)) {
      clearTimeout(mateRushTmr);
      mateRushTmr = setTimeout(() => executeMateRushStep(curFen), 280);
      return;
    }

    if (mateRushIdx >= mateRushLine.length) {
      mateRushLine = [];
      mateRushIdx = 0;
      askMateRush(curFen);
      return;
    }

    const mv = mateRushLine[mateRushIdx];
    if (!mv) {
      mateRushIdx++;
      mateRushTmr = setTimeout(() => executeMateRushStep(curFen), 100);
      return;
    }

    clearArrows('best');
    drawBestHighlight(mv, { score: 999, isMate: true, mateIn: 1 });
    updateMiniSummary(mv, 999, true, 1);

    const delay = 250 + Math.random() * 130;
    clearTimeout(mateRushTmr);
    mateRushTmr = setTimeout(() => {
      if (!mateRushActive || !running) return;
      const f = getFen();
      if (!f || !isMyTurn(f)) {
        mateRushTmr = setTimeout(() => executeMateRushStep(f || curFen), 220);
        return;
      }

      lastExec = Date.now();
      lastMovedBoard = getBoardPart(f);
      execMove(mv, false);
      mateRushIdx += 2;

      clearTimeout(mateRushTmr);
      mateRushTmr = setTimeout(() => {
        if (!mateRushActive || !running) return;
        executeMateRushStep(getFen());
      }, 650);
    }, delay);
  }

  function askMateRush(fen) {
    if (!fen || !running || !isMyTurn(fen)) return;
    if (mateRushSearching && modeStream === 'best') return;
    mateRushSearching = true;
    bTok++;
    bFen = fen;
    bLines = {};
    modeStream = 'best';
    streamStartedAt = Date.now();
    if (!engine) {
      mateRushSearching = false;
      modeStream = 'idle';
      const fb = fallbackMove(fen);
      if (fb) handleBest(fb, { score: 0, depth: 1 }, bTok, fen);
      return;
    }
    applyEloToEngine();
    try {
      engine.postMessage('setoption name UCI_LimitStrength value false');
      engine.postMessage('setoption name Skill Level value 20');
      engine.postMessage('setoption name MultiPV value 1');
      engine.postMessage(`position fen ${fen}`);
      engine.postMessage('go depth 18 movetime 750');
      armWatchdog(bTok, fen);
      setStatus('MATE RUSH: Mencari forced mate...');
    } catch (e) {
      mateRushSearching = false;
      modeStream = 'idle';
    }
  }

  function toggleMateRush() {
    mateRushActive = !mateRushActive;
    CFG.mateRush = mateRushActive;
    if (!mateRushActive) {
      clearTimeout(mateRushTmr);
      mateRushLine = [];
      mateRushIdx = 0;
      mateRushSearching = false;
      updateMateRushButton(false, 0);
      setStatus('Mate Rush OFF');
      showToast('Mate Rush dinonaktifkan', 'info', 2000);
      applyEloToEngine();
      return;
    }
    if (!running) {
      startLoop();
      const engEl = document.getElementById('cm-eng');
      if (engEl) engEl.checked = true;
    }
    showToast('Mate Rush aktif — mencari forced mate...', 'rush', 2500);
    setStatus('MATE RUSH: Aktif');
    updateMateRushButton(true, 0);
    lastBoardHash = '';
    bResult = null;
    const fen = getFen();
    if (fen && isMyTurn(fen)) askMateRush(fen);
  }

  function updateMateRushButton(active, mateIn) {
    const btn = document.getElementById('cm-mate-rush-btn');
    if (!btn) return;
    if (active && mateIn > 0) {
      btn.textContent = `Mate Rush — M${mateIn} Ditemukan`;
      btn.style.background = 'rgba(239,68,68,.22)';
      btn.style.borderColor = 'rgba(239,68,68,.55)';
      btn.style.color = '#fca5a5';
    } else if (active) {
      btn.textContent = 'Mate Rush — Mencari...';
      btn.style.background = 'rgba(239,68,68,.14)';
      btn.style.borderColor = 'rgba(239,68,68,.4)';
      btn.style.color = '#fca5a5';
    } else {
      btn.textContent = 'Mate Rush';
      btn.style.background = '';
      btn.style.borderColor = '';
      btn.style.color = '';
    }
  }

  // ── ENEMY EVAL TOAST ─────────────────────────────────────────────────────────
  function triggerEnemyEvalToast(enemyMove, currentBestScore, isMate, mateIn) {
    if (!CFG.showEnemy) return;
    if (prevBestScoreForUs === null) {
      prevBestScoreForUs = currentBestScore;
      return;
    }

    const type = classifyEnemyMove(prevBestScoreForUs, currentBestScore, isMate, mateIn);
    const evalNow = evalLabel(currentBestScore, isMate, mateIn);

    const msgs = {
      blunder:    `${enemyMove} — Blunder! Eval sekarang ${evalNow}`,
      mistake:    `${enemyMove} — Mistake. Eval ${evalNow}`,
      inaccuracy: `${enemyMove} — Inaccuracy. Eval ${evalNow}`,
      good:       `${enemyMove} — Good move. Eval ${evalNow}`,
      best:       `${enemyMove} — Best move! Eval ${evalNow}`,
      mate:       `${enemyMove} — Checkmate!`,
    };

    showToast(msgs[type] || `${enemyMove} — Eval ${evalNow}`, type, 2600);
    prevBestScoreForUs = currentBestScore;
  }

  function askBest(fen) {
    if (!fen || !running || !isMyTurn(fen)) return;
    if (mateRushActive) { askMateRush(fen); return; }
    clearTimeout(enemyTmr);
    bTok++;
    bFen = fen;
    bLines = {};
    modeStream = 'best';
    streamStartedAt = Date.now();
    if (!engine) {
      const fb = fallbackMove(fen);
      modeStream = 'idle';
      if (fb) handleBest(fb, { score: 0, depth: 1 }, bTok, fen);
      return;
    }
    applyEloToEngine();
    const ep = getEffectiveEngineParams();
    const elo = getActiveElo();
    const needMulti = CFG.profile !== 'stockfish' || CFG.antiBlunder || elo < 1320;
    const pvN = needMulti ? Math.max(5, ep.multiPV) : 1;
    const fastTime = Math.min(ep.movetime, CFG.profile === 'full' ? 350 : 650);
    try {
      engine.postMessage(`setoption name MultiPV value ${pvN}`);
      engine.postMessage(`position fen ${fen}`);
      engine.postMessage(`go depth ${Math.min(ep.depth, 16)} movetime ${fastTime}`);
      armWatchdog(bTok, fen);
    } catch (e) {
      modeStream = 'idle';
      const fb = fallbackMove(fen);
      if (fb) handleBest(fb, { score: 0, depth: 1 }, bTok, fen);
    }
  }

  function setFenTurn(fen, targetColor) {
    if (!fen) return fen;
    const p = fen.trim().split(/\s+/);
    p[1] = targetColor;
    return p.join(' ');
  }

  function fallbackEnemyMoves(fen) {
    const board = getBoard();
    if (!board) return [];
    const opp = oppColor();
    const myAtk = getAttacked(board, myColor());
    const candidates = [];
    const addCand = (fromSq, f, r, nf, nr) => {
      if (nf < 1 || nf > 8 || nr < 1 || nr > 8) return;
      const toSq = `${FILES[nf - 1]}${nr}`;
      const occ = findPieceAt(board, nf, nr);
      let isOwn = false, capVal = 0;
      if (occ) {
        const tc = Array.from(occ.classList || []).find(c => /^[wb][pnbrqk]$/i.test(c));
        if (tc) {
          if (tc[0].toLowerCase() === opp) isOwn = true;
          else capVal = PIECE_VAL[tc[1].toLowerCase()] || 1;
        }
      }
      if (isOwn) return;
      const mp = pieceAt(board, fromSq);
      const pv = PIECE_VAL[mp ? mp.type : 'p'] || 1;
      let sc = capVal * 2.2 + (myAtk.has(toSq) ? -pv * 0.9 : 0.4);
      if (mp && mp.type === 'p' && ((opp === 'b' && nr <= 3) || (opp === 'w' && nr >= 6))) sc += 0.9;
      candidates.push({ move: `${fromSq}${toSq}`, score: sc, depth: 1, isMate: false, mateIn: 0 });
    };
    for (const p of queryPieces(board)) {
      const cls = Array.from(p.classList || []);
      const pc = cls.find(c => /^[wb][pnbrqk]$/i.test(c));
      const sq = cls.find(c => /^square-[1-8][1-8]$/.test(c));
      if (!pc || !sq || pc[0].toLowerCase() !== opp) continue;
      const f = parseInt(sq[7], 10), r = parseInt(sq[8], 10), t = pc[1].toLowerCase();
      const fromSq = `${FILES[f - 1]}${r}`;
      if (t === 'p') {
        const d = opp === 'w' ? 1 : -1;
        if (!findPieceAt(board, f, r + d)) addCand(fromSq, f, r, f, r + d);
        for (const df of [-1, 1]) {
          const nf = f + df, nr = r + d;
          if (nf >= 1 && nf <= 8 && nr >= 1 && nr <= 8 && findPieceAt(board, nf, nr)) addCand(fromSq, f, r, nf, nr);
        }
      } else if (t === 'n') {
        for (const [df, dr] of [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]]) addCand(fromSq, f, r, f + df, r + dr);
      } else if (t === 'k') {
        for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) if (df || dr) addCand(fromSq, f, r, f + df, r + dr);
      } else {
        const dirs = [];
        if (t === 'b' || t === 'q') dirs.push([1, 1], [1, -1], [-1, 1], [-1, -1]);
        if (t === 'r' || t === 'q') dirs.push([1, 0], [-1, 0], [0, 1], [0, -1]);
        for (const [df, dr] of dirs) {
          let cf = f + df, cr = r + dr;
          while (cf >= 1 && cf <= 8 && cr >= 1 && cr <= 8) {
            const occ = findPieceAt(board, cf, cr);
            addCand(fromSq, f, r, cf, cr);
            if (occ) break;
            cf += df; cr += dr;
          }
        }
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    return candidates.slice(0, Math.max(1, CFG.multiPV || 3));
  }

  function askEnemy(rawFen) {
    if (!CFG.showEnemy || !rawFen || !running) return;
    const bKey = getBoardPart(rawFen);
    if (!bKey) return;
    if (modeStream === 'enemy' && lastEnemyBoardKey === bKey) return;
    const fbNow = fallbackEnemyMoves(rawFen);
    if (fbNow.length && (!lastEnemyMoves.length || lastEnemyBoardKey !== bKey)) {
      lastEnemyMoves = fbNow;
      renderEnemyArrows(fbNow);
    }
    if (!engine) { enemyAnalyzedForBoard = bKey; return; }
    if (modeStream === 'best') {
      clearTimeout(enemyTmr);
      enemyTmr = setTimeout(() => {
        if (running && CFG.showEnemy && modeStream === 'idle') {
          const cf = getFen();
          if (cf) askEnemy(cf);
        }
      }, 150);
      return;
    }
    const oppFen = setFenTurn(rawFen, oppColor());
    eTok++; eFen = oppFen; lastEnemyBoardKey = bKey; eLines = {}; modeStream = 'enemy'; streamStartedAt = Date.now();
    const ep = getEffectiveEngineParams();
    try {
      engine.postMessage('setoption name UCI_LimitStrength value false');
      engine.postMessage(`setoption name MultiPV value ${Math.max(1, ep.multiPV)}`);
      engine.postMessage(`position fen ${oppFen}`);
      engine.postMessage(`go depth ${Math.min(ep.depth, 7)} movetime 220`);
      armEnemyWatchdog(eTok, rawFen);
    } catch (e) {
      modeStream = 'idle';
      enemyAnalyzedForBoard = bKey;
      handleEnemy(fbNow, eTok, rawFen);
    }
  }

  // ── TACTICAL HELPERS ─────────────────────────────────────────────────────────
  function pieceAt(board, coord) {
    if (!coord || coord.length < 2) return null;
    const f = FILE_MAP[coord[0].toLowerCase()], r = parseInt(coord[1], 10);
    if (!f || !r) return null;
    const el = findPieceAt(board, f, r);
    if (!el) return null;
    const c = Array.from(el.classList || []).find(c => /^[wb][pnbrqk]$/i.test(c));
    return c ? { color: c[0].toLowerCase(), type: c[1].toLowerCase() } : null;
  }

  function getAttacked(board, color) {
    const set = new Set();
    if (!board) return set;
    const add = (f, r) => {
      if (f >= 1 && f <= 8 && r >= 1 && r <= 8) { set.add(`${FILES[f - 1]}${r}`); return true; }
      return false;
    };
    const ray = (f, r, df, dr) => {
      let cf = f + df, cr = r + dr;
      while (cf >= 1 && cf <= 8 && cr >= 1 && cr <= 8) {
        set.add(`${FILES[cf - 1]}${cr}`);
        if (findPieceAt(board, cf, cr)) break;
        cf += df; cr += dr;
      }
    };
    queryPieces(board).forEach(p => {
      const cls = Array.from(p.classList || []);
      const pc = cls.find(c => /^[wb][pnbrqk]$/i.test(c));
      const sq = cls.find(c => /^square-[1-8][1-8]$/.test(c));
      if (!pc || !sq || pc[0].toLowerCase() !== color) return;
      const t = pc[1].toLowerCase(), f = parseInt(sq[7], 10), r = parseInt(sq[8], 10);
      if (t === 'p') { const d = color === 'w' ? 1 : -1; add(f - 1, r + d); add(f + 1, r + d); }
      else if (t === 'n') [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]].forEach(([df, dr]) => add(f + df, r + dr));
      else if (t === 'b') [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(([df, dr]) => ray(f, r, df, dr));
      else if (t === 'r') [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([df, dr]) => ray(f, r, df, dr));
      else if (t === 'q') [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([df, dr]) => ray(f, r, df, dr));
      else if (t === 'k') for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) if (df || dr) add(f + df, r + dr);
    });
    return set;
  }

  function kingInfo(board, color) {
    for (const p of queryPieces(board)) {
      const cls = Array.from(p.classList || []);
      if (!cls.some(c => c.toLowerCase() === `${color}k`)) continue;
      const sq = cls.find(c => /^square-[1-8][1-8]$/.test(c));
      if (!sq) continue;
      const f = parseInt(sq[7], 10), r = parseInt(sq[8], 10);
      return { f, r, onEdge: f === 1 || f === 8 || r === 1 || r === 8, inCorner: (f === 1 || f === 8) && (r === 1 || r === 8) };
    }
    return null;
  }

  function givesCheck(board, mv, attacker) {
    if (!board || !mv || mv.length < 4) return false;
    const def = attacker === 'w' ? 'b' : 'w';
    const eK = kingInfo(board, def); if (!eK) return false;
    const tc = FILE_MAP[mv[2]], tr = parseInt(mv[3], 10);
    const mp = pieceAt(board, mv.slice(0, 2));
    const t = mp ? mp.type : 'q';
    const df = Math.abs(tc - eK.f), dr = Math.abs(tr - eK.r);
    if (t === 'n') return (df === 1 && dr === 2) || (df === 2 && dr === 1);
    if (t === 'b') return df === dr && df > 0;
    if (t === 'r') return (tc === eK.f || tr === eK.r) && (df + dr > 0);
    if (t === 'q') return ((df === dr || tc === eK.f || tr === eK.r) && (df + dr > 0));
    if (t === 'p') { const d = attacker === 'w' ? 1 : -1; return dr === 0 && (tr - eK.r) === -d && df === 1; }
    return false;
  }

  function opensKingShield(mv, board, turn) {
    if (!board || !mv || mv.length < 4) return false;
    const from = mv.slice(0, 2), to = mv.slice(2, 4);
    const mp = pieceAt(board, from); if (!mp || mp.color !== turn) return false;
    const myK = kingInfo(board, turn); if (!myK) return false;
    const ff = FILE_MAP[from[0]], fr = parseInt(from[1], 10), tf = FILE_MAP[to[0]], tr = parseInt(to[1], 10);
    if (!ff || !fr || !tf || !tr) return false;
    const nearKing = Math.abs(ff - myK.f) <= 1 && Math.abs(fr - myK.r) <= 2;
    const homeRanks = turn === 'w' ? (fr === 2 || fr === 3) : (fr === 7 || fr === 6);
    if (!nearKing || !homeRanks) return false;
    if (mp.type === 'p' && (ff >= 6 || ff <= 3)) return true;
    if ((mp.type === 'n' || mp.type === 'b') && (Math.abs(tf - myK.f) >= 2 || Math.abs(tr - myK.r) >= 2)) return true;
    return false;
  }

  function scoreMove(cand, board, turn, eAtk, mAtk, fen) {
    let adj = cand.score;
    const elo = getActiveElo();
    if (CFG.profile === 'stockfish' && !CFG.antiBlunder) return adj;
    const mv = cand.move; if (!mv || mv.length < 4) return adj;
    const from = mv.slice(0, 2), to = mv.slice(2, 4);
    const mp = pieceAt(board, from), tp = pieceAt(board, to);
    const pv = PIECE_VAL[mp ? mp.type : 'p'] || 1;
    const isFull = CFG.profile === 'full' || mateRushActive;
    const eloScale = isFull ? 1.35 : Math.max(0.25, Math.min(1.25, (elo - ELO_MIN) / 2400));
    if (mp && eAtk.has(from)) { if (!eAtk.has(to)) adj += pv * 1.25 * eloScale; else if (mAtk.has(to)) adj += pv * 0.4 * eloScale; }
    if (eAtk.has(to)) { if (!mAtk.has(to)) { adj -= pv * 1.4 * eloScale; } else { const cv = tp ? PIECE_VAL[tp.type] || 0 : 0; if (pv > cv + 0.35) adj -= (pv - cv) * 0.9 * eloScale; } }
    if (tp && tp.color !== turn) { const tv = PIECE_VAL[tp.type] || 1; adj += Math.min(3.5, tv * 0.5 * eloScale); if (!eAtk.has(to)) adj += tv * 0.7 * eloScale; }
    if (isFull && opensKingShield(mv, board, turn)) adj -= 1.65;
    const eK = kingInfo(board, turn === 'w' ? 'b' : 'w');
    const ePc = queryPieces(board).filter(p => Array.from(p.classList || []).some(c => new RegExp(`^${turn === 'w' ? 'b' : 'w'}[pnbrqk]$`, 'i').test(c))).length;
    const cornered = eK && (eK.onEdge || eK.inCorner), low = ePc <= 5;
    const chk = givesCheck(board, mv, turn);
    const tf = FILE_MAP[to[0]], tr = parseInt(to[1], 10);
    if (eK && tf && tr) { const dist = Math.abs(tf - eK.f) + Math.abs(tr - eK.r); if (dist <= 2) adj += 1.2 * eloScale; else if (dist <= 4) adj += 0.5 * eloScale; if (eAtk.has(to) && !mAtk.has(to) && Math.abs(tf - eK.f) <= 1 && Math.abs(tr - eK.r) <= 1) adj += 0.8 * eloScale; }
    if (cand.isMate && cand.mateIn > 0) adj += (isFull ? 42 : 35) - Math.min(cand.mateIn, 10);
    else if (cornered || low) { if (eK && tf && tr) { const dist = Math.abs(tf - eK.f) + Math.abs(tr - eK.r); if (dist <= 3) adj += 0.8; } const fk = (fen || '').split(' ').slice(0, 2).join(' '); const prev = recentChecks.get(fk); if (chk) { if (prev === mv || (!cand.isMate && adj < 4.5)) adj -= 2.5; else adj += 0.5; } }
    return adj;
  }

  function applyLowEloSelection(ranked, elo) {
    if (!ranked.length || ranked.length === 1) return ranked[0] ? ranked[0].c : null;
    const weakness = 1 - ((elo - ELO_MIN) / (1320 - ELO_MIN));
    const temp = 0.5 + weakness * 4.5;
    const maxScore = ranked[0].adj;
    const weights = ranked.map((item, idx) => { const diff = Math.max(0, maxScore - item.adj); return Math.exp(-diff / temp) * (1 + weakness * idx * 0.35); });
    const total = weights.reduce((a, b) => a + b, 0);
    let r = Math.random() * total;
    for (let i = 0; i < ranked.length; i++) { r -= weights[i]; if (r <= 0) return ranked[i].c; }
    return ranked[ranked.length - 1].c;
  }

  function classifyMissPattern(item, bestEntry, board, turn, eAtk, mAtk, maxLevel) {
    const mv = item.c.move; if (!board || !mv || mv.length < 4) return null;
    const from = mv.slice(0, 2), to = mv.slice(2, 4);
    const mp = pieceAt(board, from), tp = pieceAt(board, to);
    if (!mp || mp.color !== turn) return null;
    if (mp.type === 'q' || mp.type === 'k') return null;
    if (item.c.isMate && item.c.mateIn < 0) return null;
    const pv = PIECE_VAL[mp.type] || 1;
    const rawDrop = bestEntry.c.score - item.c.score;
    if (maxLevel >= 4 && pv <= 3.2 && eAtk.has(to) && !mAtk.has(to) && rawDrop <= 3.6) return 'm4:hang';
    if (maxLevel >= 3 && pv >= 3 && pv <= 5 && eAtk.has(to)) { const capturedVal = tp ? (PIECE_VAL[tp.type] || 0) : 0; const diff = pv - capturedVal; if (diff >= 1.2 && diff <= 2.5 && rawDrop <= 3.2) return 'm3:trade'; }
    if (maxLevel >= 2 && rawDrop <= 2.4 && opensKingShield(mv, board, turn)) return 'm2:shield';
    if (maxLevel >= 1 && !eAtk.has(to) && rawDrop >= 0.35 && rawDrop <= 1.15) return 'm1:hesitate';
    return null;
  }

  function safeHumanSlip(ranked, board, turn, eAtk, mAtk) {
    if (!ranked.length) return { move: null, slipped: false, reason: '' };
    if (ranked.length === 1) return { move: ranked[0].c, slipped: false, reason: '' };
    const elo = getActiveElo();
    const bestEntry = ranked[0];
    if (bestEntry.c.isMate && bestEntry.c.mateIn > 0 && bestEntry.c.mateIn <= 6 && elo >= 900) return { move: bestEntry.c, slipped: false, reason: '' };
    if (bestEntry.c.score < -3.0 && elo >= 1000) return { move: bestEntry.c, slipped: false, reason: '' };
    const myK = kingInfo(board, turn);
    const myKingInCheck = myK ? eAtk.has(`${FILES[myK.f - 1]}${myK.r}`) : false;
    const minSpacing = elo < 900 ? 2 : elo < 1600 ? 3 : elo < 2300 ? 4 : 6;
    if (myKingInCheck || movesSinceSlip < minSpacing) return { move: bestEntry.c, slipped: false, reason: '' };
    const maxLevel = Math.max(1, Math.min(4, parseInt(CFG.missLevel, 10) || 4));
    const eloFactor = Math.max(0.04, Math.min(0.32, 0.34 - ((elo - ELO_MIN) / (ELO_MAX - ELO_MIN)) * 0.30));
    const slipChance = Math.min(0.42, eloFactor + (maxLevel - 1) * 0.02);
    if (Math.random() >= slipChance) return { move: bestEntry.c, slipped: false, reason: '' };
    const pool = [];
    for (let i = 1; i < ranked.length; i++) { const kind = classifyMissPattern(ranked[i], bestEntry, board, turn, eAtk, mAtk, maxLevel); if (kind) pool.push({ entry: ranked[i], kind }); }
    if (pool.length) { const picked = pool[Math.floor(Math.random() * pool.length)]; return { move: picked.entry.c, slipped: true, reason: picked.kind }; }
    return { move: bestEntry.c, slipped: false, reason: '' };
  }

  function selectMove(lines, engineBest, tok, fenSnap) {
    if (tok !== bTok || !running) return;
    const fen = fenSnap || getFen();
    const elo = getActiveElo();
    if (CFG.profile === 'stockfish' && !CFG.antiBlunder && elo >= 1320) {
      const top = lines[0] || { move: engineBest, score: 0, depth: 1 };
      handleBest(engineBest || top.move, top, tok, fen);
      return;
    }
    const raw = lines.length ? lines.slice(0, 7) : [{ move: engineBest, score: 0, depth: 1 }];
    const board = getBoard(), turn = getTurn(fen);
    const eAtk = getAttacked(board, turn === 'w' ? 'b' : 'w');
    const mAtk = getAttacked(board, turn);
    const ranked = raw.filter(c => c && c.move).map(c => ({ c, adj: scoreMove(c, board, turn, eAtk, mAtk, fen) })).sort((a, b) => b.adj - a.adj);
    if (!ranked.length) { handleBest(engineBest, { score: 0, depth: 1 }, tok, fen); return; }
    let chosen = ranked[0].c, slipped = false, reason = '';
    if (CFG.profile === 'stockfish') {
      chosen = elo < 1320 ? (applyLowEloSelection(ranked, elo) || ranked[0].c) : ranked[0].c;
    } else if (CFG.profile === 'human') {
      if (elo < 1100 && Math.random() < 0.45) {
        chosen = applyLowEloSelection(ranked, elo) || ranked[0].c;
        slipped = chosen.move !== ranked[0].c.move;
        reason = slipped ? `elo:${elo}` : '';
      } else {
        const res = safeHumanSlip(ranked, board, turn, eAtk, mAtk);
        chosen = res.move || ranked[0].c;
        slipped = res.slipped;
        reason = res.reason || '';
      }
      movesSinceSlip = slipped ? 0 : movesSinceSlip + 1;
    } else {
      movesSinceSlip++;
    }
    const fk = (fen || '').split(' ').slice(0, 2).join(' ');
    if (givesCheck(board, chosen.move, turn)) {
      recentChecks.set(fk, chosen.move);
      if (recentChecks.size > 40) recentChecks.delete(recentChecks.keys().next().value);
    }
    prevBestScoreForUs = chosen.score;
    handleBest(chosen.move, { ...chosen, slipped, reason }, tok, fen);
  }

  function fallbackMove(fen) {
    const board = getBoard(); if (!board) return null;
    const turn = getTurn(fen);
    const eAtk = getAttacked(board, turn === 'w' ? 'b' : 'w');
    const mAtk = getAttacked(board, turn);
    const cands = [];
    const tryAdd = (fromSq, f, r, nf, nr, promo = '') => {
      if (nf < 1 || nf > 8 || nr < 1 || nr > 8) return;
      const tp = findPieceAt(board, nf, nr);
      if (tp) { const tc = Array.from(tp.classList || []).find(c => /^[wb][pnbrqk]$/i.test(c)); if (tc && tc[0].toLowerCase() === turn) return; }
      cands.push({ move: `${fromSq}${FILES[nf - 1]}${nr}${promo}`, score: 0, depth: 1, isMate: false, mateIn: 0 });
    };
    for (const p of queryPieces(board)) {
      const cls = Array.from(p.classList || []);
      const pc = cls.find(c => /^[wb][pnbrqk]$/i.test(c));
      const sq = cls.find(c => /^square-[1-8][1-8]$/.test(c));
      if (!pc || !sq || pc[0].toLowerCase() !== turn) continue;
      const f = parseInt(sq[7], 10), r = parseInt(sq[8], 10), t = pc[1].toLowerCase();
      const fromSq = `${FILES[f - 1]}${r}`;
      if (t === 'p') {
        const d = turn === 'w' ? 1 : -1;
        const promo = (r + d === 8 || r + d === 1) ? 'q' : '';
        if (!findPieceAt(board, f, r + d)) tryAdd(fromSq, f, r, f, r + d, promo);
        for (const df of [-1, 1]) {
          const nf = f + df, nr = r + d;
          if (nf >= 1 && nf <= 8 && nr >= 1 && nr <= 8 && findPieceAt(board, nf, nr)) tryAdd(fromSq, f, r, nf, nr, promo);
        }
      } else if (t === 'n') {
        for (const [df, dr] of [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]]) tryAdd(fromSq, f, r, f + df, r + dr);
      } else if (t === 'k') {
        for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) if (df || dr) tryAdd(fromSq, f, r, f + df, r + dr);
      } else {
        const dirs = [];
        if (t === 'b' || t === 'q') dirs.push([1, 1], [1, -1], [-1, 1], [-1, -1]);
        if (t === 'r' || t === 'q') dirs.push([1, 0], [-1, 0], [0, 1], [0, -1]);
        for (const [df, dr] of dirs) {
          let cf = f + df, cr = r + dr;
          while (cf >= 1 && cf <= 8 && cr >= 1 && cr <= 8) {
            const occ = findPieceAt(board, cf, cr);
            tryAdd(fromSq, f, r, cf, cr);
            if (occ) break;
            cf += df; cr += dr;
          }
        }
      }
    }
    if (!cands.length) return null;
    cands.sort((a, b) => scoreMove(b, board, turn, eAtk, mAtk, fen) - scoreMove(a, board, turn, eAtk, mAtk, fen));
    return cands[0].move;
  }

  // ── BOARD / FEN ──────────────────────────────────────────────────────────────
  function isFlipped() {
    const b = getBoard(); if (!b) return false;
    if (b.classList.contains('flipped') || b.hasAttribute('flipped')) return true;
    const pieces = queryPieces(b); let bottomBlack = 0, bottomWhite = 0;
    for (const p of pieces) {
      const cls = Array.from(p.classList || []);
      const pc = cls.find(c => /^[wb][pnbrqk]$/i.test(c));
      const sq = cls.find(c => /^square-[1-8][1-8]$/.test(c));
      if (!pc || !sq) continue;
      const rank = parseInt(sq[8], 10);
      if (rank <= 2) {
        if (pc[0].toLowerCase() === 'b') bottomBlack++;
        if (pc[0].toLowerCase() === 'w') bottomWhite++;
      }
    }
    return bottomBlack > bottomWhite;
  }
  function myColor() { return isFlipped() ? 'b' : 'w'; }
  function oppColor() { return myColor() === 'w' ? 'b' : 'w'; }

  function getStableTurn(board, boardFen) {
    if (!boardFen) return myColor();
    const mine = myColor(), opp = oppColor();

    if (lastMovedBoard) {
      if (boardFen === lastMovedBoard) {
        lockedBoardHash = boardFen;
        lockedTurn = opp;
        return opp;
      }
      lastMovedBoard = '';
    }

    const activeClock = document.querySelector('.clock-component.clock-player-turn, .player-turn .clock-component');
    if (activeClock) {
      const cls = (activeClock.className || '').toLowerCase();
      if (cls.includes('white')) { lockedBoardHash = boardFen; lockedTurn = 'w'; return 'w'; }
      if (cls.includes('black')) { lockedBoardHash = boardFen; lockedTurn = 'b'; return 'b'; }
    }

    lockedBoardHash = boardFen;
    lockedTurn = mine;
    return mine;
  }

  function fenFromDom(board) {
    const b = board || getBoard(); if (!b) return null;
    const pieces = queryPieces(b); if (!pieces.length) return null;
    let boardPart = '';
    for (let rank = 8; rank >= 1; rank--) {
      if (rank < 8) boardPart += '/';
      for (let file = 1; file <= 8; file++) {
        const p = findPieceAt(b, file, rank);
        if (!p) {
          const last = boardPart.slice(-1);
          if (last && !isNaN(last) && last !== '/') boardPart = boardPart.slice(0, -1) + (parseInt(last, 10) + 1);
          else boardPart += '1';
        } else {
          let c = '';
          for (const cl of Array.from(p.classList || [])) {
            if (cl.length === 2 && /^[wb][pnbrqk]$/i.test(cl)) { c = cl; break; }
          }
          boardPart += c ? (c[0].toLowerCase() === 'w' ? c[1].toUpperCase() : c[1].toLowerCase()) : '1';
        }
      }
    }
    return `${boardPart} ${getStableTurn(b, boardPart)} - - 0 1`;
  }

  function getFen() { const b = getBoard(); if (!b) return null; return fenFromDom(b); }
  function getBoardPart(fen) { return fen ? (fen.split(' ')[0] || '') : ''; }
  function getTurn(fen) { return fen ? (fen.split(' ')[1] || myColor()) : myColor(); }
  function isMyTurn(fen) { return Boolean(fen) && getTurn(fen) === myColor(); }

  // ── HIGHLIGHT SYSTEM (corner bracket + percentage) ───────────────────────────
  function ensureHighlightStyle() {
    if (document.getElementById('cm-hl-style')) return;
    const st = document.createElement('style');
    st.id = 'cm-hl-style';
    st.textContent = `
      @keyframes cmHlIn{0%{opacity:0;transform:scale(.92)}100%{opacity:1;transform:scale(1)}}
      @keyframes cmHlPct{0%{opacity:0;transform:translateY(2px)}100%{opacity:1;transform:translateY(0)}}
      .cm-hl{animation:cmHlIn .18s ease-out both;position:absolute;pointer-events:none;will-change:transform,opacity}
      .cm-hl-pct{
        position:absolute;
        font-family:system-ui,-apple-system,sans-serif;
        font-size:10px;font-weight:800;letter-spacing:-.2px;
        line-height:1.1;
        animation:cmHlPct .2s ease-out both;
        pointer-events:none;
        will-change:transform,opacity;
      }
    `;
    (document.head || document.documentElement).appendChild(st);
  }

  function getArrowHost(board) {
    if (!board) return null;
    const parent = board.parentElement;
    if (parent && parent !== document.body && parent !== document.documentElement) {
      if (window.getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
      return parent;
    }
    if (window.getComputedStyle(board).position === 'static') board.style.position = 'relative';
    return board;
  }

  function getOverlayBox(board) {
    ensureHighlightStyle();
    const host = getArrowHost(board); if (!host || !board) return null;
    let box = host.querySelector('.cm-arrow-layer');
    if (!box) { box = document.createElement('div'); box.className = 'cm-arrow-layer'; host.appendChild(box); }
    const bRect = board.getBoundingClientRect(), hRect = host.getBoundingClientRect();
    const left = bRect.left - hRect.left, top = bRect.top - hRect.top;
    const W = bRect.width || board.offsetWidth, H = bRect.height || board.offsetHeight;
    box.style.cssText = `position:absolute;left:${left}px;top:${top}px;width:${W}px;height:${H}px;pointer-events:none;z-index:9999;overflow:visible`;
    return { box, W, H };
  }

  function clearArrows(type = 'all') {
    if (type === 'all' || type === 'best') { clearTimeout(bestAppearTmr); document.querySelectorAll('.cm-best-arrow').forEach(e => e.remove()); }
    if (type === 'all' || type === 'enemy') document.querySelectorAll('.cm-enemy-arrow').forEach(e => e.remove());
  }

  function sqTopLeft(file, rank, W, H, flipped) {
    const sw = W / 8, sh = H / 8;
    return {
      x: flipped ? (8 - file) * sw : (file - 1) * sw,
      y: flipped ? (rank - 1) * sh : (8 - rank) * sh,
      sw, sh,
    };
  }

  function sqXY(file, rank, W, H, flipped) {
    const sw = W / 8, sh = H / 8;
    return { x: flipped ? (8 - file) * sw + sw / 2 : (file - 1) * sw + sw / 2, y: flipped ? (rank - 1) * sh + sh / 2 : (8 - rank) * sh + sh / 2 };
  }

  function isEnemyMove(board, mv) {
    if (!board || !mv || mv.length < 4) return false;
    const from = mv.slice(0, 2).toLowerCase(), to = mv.slice(2, 4).toLowerCase();
    if (from === to) return false;
    const pc = pieceAt(board, from); return Boolean(pc && pc.color === oppColor());
  }

  function scoreToPercent(score, isMate, mateIn) {
    if (isMate && mateIn > 0) return 99;
    if (isMate && mateIn < 0) return 1;
    const clamped = Math.max(-8, Math.min(8, score));
    return Math.round(50 + clamped * 5.5);
  }

  function drawSquareHighlight(sq, color, opacity, pct, cls, zIndex) {
    if (!running || !sq || sq.length < 2) return false;
    const board = getBoard(); if (!board) return false;
    const fc = FILE_MAP[sq[0].toLowerCase()], fr = parseInt(sq[1], 10);
    if (!fc || !fr) return false;
    const infoBox = getOverlayBox(board); if (!infoBox) return false;
    const { box, W, H } = infoBox;
    if (!W || !H) return false;
    const fl = isFlipped();
    const { x, y, sw, sh } = sqTopLeft(fc, fr, W, H, fl);

    const pad = sw * 0.07;
    const arm = sw * 0.28;
    const thick = Math.max(2, sw * 0.075);
    const x0 = x + pad, y0 = y + pad;
    const x1 = x + sw - pad, y1 = y + sh - pad;

    const corners = [
      `M${x0 + arm},${y0} L${x0},${y0} L${x0},${y0 + arm}`,
      `M${x1 - arm},${y0} L${x1},${y0} L${x1},${y0 + arm}`,
      `M${x1 - arm},${y1} L${x1},${y1} L${x1},${y1 - arm}`,
      `M${x0 + arm},${y1} L${x0},${y1} L${x0},${y1 - arm}`,
    ];

    const svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svgEl.classList.add('cm-hl', cls);
    svgEl.style.cssText = `position:absolute;top:0;left:0;width:${W}px;height:${H}px;pointer-events:none;z-index:${zIndex};overflow:visible`;
    svgEl.innerHTML = corners.map(d =>
      `<path d="${d}" stroke="${color}" stroke-width="${thick}" stroke-linecap="round" stroke-linejoin="round" fill="none" stroke-opacity="${opacity}"/>`
    ).join('');
    box.appendChild(svgEl);

    if (pct !== null && pct !== undefined) {
      const lbl = document.createElement('div');
      lbl.className = 'cm-hl-pct ' + cls;
      const lblX = x + pad + 2;
      const lblY = y + sh - pad - 15;
      lbl.style.cssText = `
        left:${lblX}px;top:${lblY}px;
        color:${color};
        background:rgba(9,9,14,.82);
        padding:1px 3px;border-radius:3px;
        opacity:${Math.min(1, opacity + 0.1)};
        z-index:${zIndex + 1};
      `;
      lbl.textContent = pct + '%';
      box.appendChild(lbl);
    }

    return true;
  }

  function drawMoveHighlight(mv, color, opacity, pct, cls, zIndex) {
    if (!running || !mv || mv.length < 4) return false;
    const fromSq = mv.slice(0, 2);
    const toSq = mv.slice(2, 4);
    drawSquareHighlight(fromSq, color, opacity * 0.45, null, cls, zIndex);
    return drawSquareHighlight(toSq, color, opacity, pct, cls, zIndex);
  }

  function drawBestHighlight(mv, info) {
    if (!isMyTurn(getFen())) return false;
    const color = mateRushActive ? '#ef4444' : '#5b8ef5';
    const pct = info ? scoreToPercent(info.score, info.isMate, info.mateIn) : null;
    return drawMoveHighlight(mv, color, 0.95, pct, 'cm-best-arrow', 30);
  }

  function renderEnemyArrows(lines) {
    clearArrows('enemy');
    if (!CFG.showEnemy || !running || !Array.isArray(lines) || !lines.length) return;
    if (isMyTurn(getFen())) return;
    const board = getBoard(); if (!board) return;
    const seen = new Set();
    const valid = lines.filter(l => l && l.move && l.move.length >= 4 && !seen.has(l.move) && seen.add(l.move) && isEnemyMove(board, l.move));
    const count = Math.max(1, Math.min(5, CFG.multiPV || 3));
    valid.slice(0, count).forEach((l, i) => {
      const alpha = i === 0 ? 0.82 : i === 1 ? 0.55 : 0.36;
      const pct = i === 0 ? scoreToPercent(l.score, l.isMate, l.mateIn) : null;
      drawMoveHighlight(l.move, '#94a3b8', alpha, pct, 'cm-enemy-arrow', 14);
    });
  }

  function syncArrowsNow(fen) {
    if (!running || !fen) return false;
    const board = getBoard(); if (board) getOverlayBox(board);
    const bHash = getBoardPart(fen);
    const myTurn = isMyTurn(fen);
    if (!myTurn) {
      clearArrows('best');
      bResult = null;
      if (CFG.showEnemy && lastEnemyMoves.length && !document.querySelector('.cm-enemy-arrow')) {
        renderEnemyArrows(lastEnemyMoves);
      }
      return false;
    }
    clearArrows('enemy');
    if (bResult && getBoardPart(bResult.fen) === bHash && bResult.mv) {
      if (document.querySelector('.cm-best-arrow')) return true;
      return drawBestHighlight(bResult.mv, bResult.info);
    }
    return false;
  }

  function getProfileTag(info) {
    const elo = getActiveElo();
    if (mateRushActive) return ' [MATE RUSH]';
    if (CFG.profile === 'full') return ' [FULL:3600]';
    if (CFG.profile === 'stockfish') return ` [SF:${elo}]`;
    if (info && info.slipped) return ` [${info.reason || 'miss'}|${elo}]`;
    return ` [HUMAN:${elo}]`;
  }

  // ── HANDLERS ─────────────────────────────────────────────────────────────────
  function handleBest(mv, info, tok, fenSnap) {
    if (tok !== bTok || !running) return;
    const fen = fenSnap || getFen();
    if (!fen || !isMyTurn(fen)) { clearArrows('best'); bResult = null; return; }
    const bHash = getBoardPart(fen);
    bResult = { mv, info, fen };

    clearArrows('enemy');
    clearArrows('best');
    drawBestHighlight(mv, info);

    const sc = info ? (info.isMate ? `M${info.mateIn}` : (info.score >= 0 ? '+' : '') + info.score.toFixed(2)) : '';
    const tag = getProfileTag(info);
    updateMiniSummary(mv, info ? info.score : 0, info ? info.isMate : false, info ? info.mateIn : 0);
    setStatus(`Best: ${mv} ${sc}${tag}`);
    if (CFG.autoMove || mateRushActive) scheduleAutoMove(mv, fen, tag);
  }

  function handleEnemy(lines, tok, fenSnap) {
    if (!running || !CFG.showEnemy) return;
    if (tok && tok !== eTok && modeStream === 'enemy') return;
    const board = getBoard(); if (!board) return;
    const fNow = getFen() || fenSnap;
    const bHash = getBoardPart(fNow);
    const seen = new Set();
    const sorted = (Array.isArray(lines) ? lines : [])
      .filter(l => l && l.move && l.move.length >= 4 && isEnemyMove(board, l.move) && !seen.has(l.move) && seen.add(l.move))
      .sort((a, b) => b.score - a.score);
    const picked = sorted.length ? sorted.slice(0, Math.max(1, CFG.multiPV || 3)) : fallbackEnemyMoves(fNow);
    lastEnemyMoves = picked; lastEnemyBoardKey = bHash; enemyAnalyzedForBoard = bHash;

    if (!isMyTurn(fNow)) {
      renderEnemyArrows(picked);
      if (picked[0]) setStatus(`Giliran lawan: ${picked[0].move}`);
    } else {
      clearArrows('enemy');
      if (picked[0] && bResult) setStatus(`Lawan: ${picked[0].move} | Best: ${bResult.mv}`);
    }

    if (picked.length && prevBestScoreForUs !== null) {
      const topLine = picked[0];
      const ourEvalNow = -(topLine.score || 0);
      triggerEnemyEvalToast(topLine.move, ourEvalNow, topLine.isMate, topLine.mateIn);
    }
  }

  // ── AUTO MOVE ────────────────────────────────────────────────────────────────
  function tapPoint(board, x, y, pointerId) {
    if (!board) return;
    let target = board;
    try {
      if (board.shadowRoot && typeof board.shadowRoot.elementFromPoint === 'function') {
        const sEl = board.shadowRoot.elementFromPoint(x, y);
        if (sEl && !sEl.classList.contains('cm-arrow-svg')) target = sEl;
      }
    } catch (e) {}
    if (target === board) {
      try {
        const dEl = document.elementFromPoint(x, y);
        if (dEl && !dEl.classList.contains('cm-arrow-svg') && !dEl.closest('.cm-arrow-layer')) target = dEl;
      } catch (e) {}
    }
    const base = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, screenX: x, screenY: y, button: 0, buttons: 1, view: window };
    const pDown = { ...base, pointerId, pointerType: 'mouse', isPrimary: true };
    const pUp = { ...base, pointerId, pointerType: 'mouse', isPrimary: true, buttons: 0 };
    try { if (typeof PointerEvent === 'function') target.dispatchEvent(new PointerEvent('pointerdown', pDown)); } catch (e) {}
    try { target.dispatchEvent(new MouseEvent('mousedown', base)); } catch (e) {}
    try { if (typeof PointerEvent === 'function') target.dispatchEvent(new PointerEvent('pointerup', pUp)); } catch (e) {}
    try {
      target.dispatchEvent(new MouseEvent('mouseup', { ...base, buttons: 0 }));
      target.dispatchEvent(new MouseEvent('click', { ...base, buttons: 0 }));
    } catch (e) {}
  }

  function computeSquareCenter(board, rect, fileNum, rankNum, fl, p, allowJitter) {
    const sw = rect.width / 8, sh = rect.height / 8;
    const pt = sqXY(fileNum, rankNum, rect.width, rect.height, fl);
    const jx = allowJitter ? (Math.random() - 0.5) * sw * p.jScale : 0;
    const jy = allowJitter ? (Math.random() - 0.5) * sh * p.jScale : 0;
    return {
      x: Math.min(rect.right - 2, Math.max(rect.left + 2, rect.left + pt.x + jx)),
      y: Math.min(rect.bottom - 2, Math.max(rect.top + 2, rect.top + pt.y + jy)),
    };
  }

  function execMove(mv, isRetry = false) {
    const curFenNow = getFen();
    if (!curFenNow || !isMyTurn(curFenNow)) { autoMovePending = false; return; }
    const beforeBoardHash = getBoardPart(curFenNow);
    const board = getBoard();
    if (!board || !mv || mv.length < 4) { autoMovePending = false; return; }
    const fc = FILE_MAP[mv[0].toLowerCase()], fr = parseInt(mv[1], 10);
    const tc = FILE_MAP[mv[2].toLowerCase()], tr = parseInt(mv[3], 10);
    if (!fc || !fr || !tc || !tr) { autoMovePending = false; return; }
    const rect = board.getBoundingClientRect();
    if (!rect.width || !rect.height) { autoMovePending = false; return; }

    const p = mateRushActive
      ? { hop: 45, jitter: 10, jScale: 0.02 }
      : CFG.profile === 'full'
        ? { hop: 45, jitter: 14, jScale: 0.03 }
        : (PACE[CFG.pace] || PACE.medium);
    const fl = isFlipped();
    const fromPt = computeSquareCenter(board, rect, fc, fr, fl, p, !isRetry);
    const toPtCoord = computeSquareCenter(board, rect, tc, tr, fl, p, !isRetry);
    const hop = Math.max(40, Math.min(110, p.hop + Math.random() * p.jitter));

    tapPoint(board, fromPt.x, fromPt.y, Math.floor(Math.random() * 80) + 10);
    clearTimeout(moveTmr);
    moveTmr = setTimeout(() => {
      try {
        const curBoard = getBoard(), fCheck = getFen();
        if (!curBoard || !fCheck || !isMyTurn(fCheck)) { autoMovePending = false; return; }
        tapPoint(curBoard, toPtCoord.x, toPtCoord.y, Math.floor(Math.random() * 80) + 90);
        setTimeout(() => handlePromo(mv[4] || 'q'), 60);
        clearTimeout(retryTmr);
        retryTmr = setTimeout(() => {
          try {
            const afterFen = getFen(), afterBoardHash = getBoardPart(afterFen);
            if (running && (CFG.autoMove || mateRushActive) && isMyTurn(afterFen) && afterBoardHash === beforeBoardHash && !isRetry) {
              execMove(mv, true);
              return;
            }
            if (afterBoardHash && afterBoardHash !== beforeBoardHash) {
              lastMovedBoard = afterBoardHash;
              lockedBoardHash = afterBoardHash;
              lockedTurn = oppColor();
              clearArrows('best');
              bResult = null;
            }
          } finally {
            autoMovePending = false;
          }
        }, 150);
      } catch (e) {
        autoMovePending = false;
      }
    }, hop);
  }

  function handlePromo(promoChar) {
    const ch = (promoChar || 'q').toLowerCase();
    const board = getBoard();
    const roots = [document]; if (board && board.shadowRoot) roots.push(board.shadowRoot);
    const selectors = [`.promotion-piece.w${ch}`, `.promotion-piece.b${ch}`, `[data-piece="${ch}"]`, `[data-piece="${ch.toUpperCase()}"]`, '.promotion-piece'];
    for (const root of roots) for (const sel of selectors) { try { const el = root.querySelector(sel); if (el) { el.click(); return; } } catch (e) {} }
  }

  function scheduleAutoMove(mv, fen, tag) {
    if ((!CFG.autoMove && !mateRushActive) || !running || !mv || !fen) return;
    if (!isMyTurn(fen)) return;
    const bHash = getBoardPart(fen); if (!bHash) return;
    if (autoMovePending) return;
    if (lastMovedBoard === bHash) return;
    autoMovePending = true;
    const delay = safeDelay();
    clearTimeout(moveTmr);
    moveTmr = setTimeout(() => {
      try {
        const cf = getFen();
        if ((!CFG.autoMove && !mateRushActive) || !running || !cf || !isMyTurn(cf) || getBoardPart(cf) !== bHash) {
          autoMovePending = false;
          setStatus('Giliran berubah / batal');
          return;
        }
        lastExec = Date.now();
        execMove(mv, false);
        setStatus(`Moved: ${mv} (${delay}ms)${tag || ''}`);
      } catch (e) {
        autoMovePending = false;
        setStatus('Auto move error');
      }
    }, delay);
  }

  // ── LOOP ─────────────────────────────────────────────────────────────────────
  let loopIv = null, rafPend = false, running = false, lastBoardHash = '';

  function tick() {
    if (!running || rafPend) return;
    rafPend = true;
    requestAnimationFrame(() => {
      rafPend = false; if (!running) return;
      const fen = getFen();
      if (!fen) { clearArrows('best'); setStatus('Menunggu papan...'); return; }
      if (modeStream !== 'idle' && Date.now() - streamStartedAt > 1200) modeStream = 'idle';

      const bHash = getBoardPart(fen);
      const myTurnNow = isMyTurn(fen);
      const turnJustSwitchedToMe = myTurnNow && prevMyTurn === false;
      prevMyTurn = myTurnNow;

      if (!myTurnNow) {
        clearTimeout(moveTmr); clearTimeout(retryTmr); clearTimeout(bestAppearTmr);
        autoMovePending = false; clearArrows('best'); bResult = null;
        if (modeStream === 'best') modeStream = 'idle';
        if (CFG.showEnemy && enemyAnalyzedForBoard !== bHash && modeStream === 'idle') askEnemy(fen);
        else if (CFG.showEnemy && lastEnemyMoves.length && !document.querySelector('.cm-enemy-arrow')) renderEnemyArrows(lastEnemyMoves);
        const pred = lastEnemyMoves[0] ? ` (${lastEnemyMoves[0].move})` : '';
        setStatus(`Giliran lawan${pred}`);
        return;
      }

      clearArrows('enemy');

      if (turnJustSwitchedToMe || bHash !== lastBoardHash) {
        lastBoardHash = bHash;
        bResult = null;
        autoMovePending = false;
        if (modeStream === 'best') modeStream = 'idle';
        clearArrows('best');
        setStatus(mateRushActive ? 'MATE RUSH: Mencari forced mate...' : `Thinking... (${getActiveElo()} Elo)`);
        askBest(fen);
        return;
      }

      const hasBest = syncArrowsNow(fen);
      if ((CFG.autoMove || mateRushActive) && !autoMovePending && lastMovedBoard !== bHash && bResult && getBoardPart(bResult.fen) === bHash) {
        scheduleAutoMove(bResult.mv, fen, getProfileTag(bResult.info));
      } else if (!hasBest && modeStream === 'idle') {
        bResult = null;
        setStatus(mateRushActive ? 'MATE RUSH: Mencari...' : `Thinking... (${getActiveElo()} Elo)`);
        askBest(fen);
      }
    });
  }

  function startLoop() {
    if (running) return;
    clampDelay(); running = true; lastBoardHash = ''; lastMovedBoard = ''; lockedBoardHash = ''; lockedTurn = myColor();
    lastEnemyBoardKey = ''; enemyAnalyzedForBoard = ''; lastEnemyMoves = []; bResult = null; movesSinceSlip = 4; modeStream = 'idle'; prevBestScoreForUs = null; prevMyTurn = null;
    tick(); loopIv = setInterval(tick, CFG.profile === 'full' || mateRushActive ? 140 : 220);
    setStatus('Running');
    syncRunningUI(true);
  }

  function stopLoop() {
    running = false; rafPend = false; clearInterval(loopIv);
    clearTimeout(enemyTmr); clearTimeout(moveTmr); clearTimeout(retryTmr); clearTimeout(watchdog);
    clearTimeout(enemyWatchdog); clearTimeout(arrowTmr); clearTimeout(bestAppearTmr); clearTimeout(mateRushTmr);
    autoMovePending = false; mateRushActive = false; CFG.mateRush = false; mateRushSearching = false; modeStream = 'idle'; bTok++; eTok++;
    lastEnemyBoardKey = ''; enemyAnalyzedForBoard = ''; bResult = null; lastEnemyMoves = []; prevBestScoreForUs = null; prevMyTurn = null;
    clearArrows('all'); document.querySelectorAll('.cm-arrow-layer').forEach(e => e.remove());
    if (engine) { try { engine.postMessage('stop'); } catch (e) {} }
    setStatus('Stopped'); updateMateRushButton(false, 0);
    syncRunningUI(false);
  }

  // ── EVAL / STATUS / MINI-BAR SYNC ───────────────────────────────────────────
  function syncRunningUI(isRun) {
    const d = document.getElementById('cm-dot');
    if (d) {
      d.style.background = isRun ? '#7c5cf0' : '';
      d.style.boxShadow = isRun ? '0 0 8px rgba(124,92,240,.7)' : 'none';
      d.classList.toggle('on', isRun);
    }
    const engSw = document.getElementById('cm-eng');
    if (engSw) engSw.checked = isRun;

    const miniToggle = document.getElementById('cm-mini-toggle');
    if (miniToggle) {
      miniToggle.innerHTML = isRun
        ? '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>'
        : '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>';
      miniToggle.title = isRun ? 'Stop' : 'Start';
    }

    const miniDot = document.getElementById('cm-mini-dot');
    if (miniDot) {
      miniDot.classList.toggle('on', isRun);
    }
  }

  function updateMiniSummary(mv, score, isMate, mateIn) {
    const clamped = Math.max(-25, Math.min(25, score));
    const ev = isMate ? `M${mateIn}` : score > 900 ? 'M#' : score < -900 ? '-M#' : (clamped >= 0 ? '+' : '') + clamped.toFixed(2);
    latestBestText = mv ? `${mv} ${ev}` : ev;
    const miniVal = document.getElementById('cm-mini-val');
    if (miniVal) {
      miniVal.textContent = latestBestText;
      miniVal.style.color = clamped > 0.3 ? '#a8c4ff' : clamped < -0.3 ? '#fca5a5' : '#e2e2e8';
    }
  }

  function updateEval(score, isMate, mateIn) {
    const el = document.getElementById('cm-eval'); if (!el) return;
    const clamped = Math.max(-25, Math.min(25, score));
    const txt = isMate ? `M${mateIn}` : score > 900 ? 'M#' : score < -900 ? '-M#' : (clamped >= 0 ? '+' : '') + clamped.toFixed(2);
    el.textContent = txt;
    el.style.color = clamped > 0.3 ? '#9d84f5' : clamped < -0.3 ? '#71717a' : '#52526a';
  }

  function setStatus(msg) {
    const el = document.getElementById('cm-statusbar');
    if (el) el.textContent = msg;
    const miniVal = document.getElementById('cm-mini-val');
    if (miniVal && (latestBestText === '—' || !running)) {
      miniVal.textContent = running ? msg : 'Stopped';
    }
  }

  // ── UI ───────────────────────────────────────────────────────────────────────
  function syncEloUI(commitInput = true) {
    CFG.elo = clampElo(CFG.elo);
    const activeElo = getActiveElo();
    const isFull = CFG.profile === 'full' || mateRushActive;
    const eloSlider = document.getElementById('cm-elo-r');
    const eloInput = document.getElementById('cm-elo-in');
    const eloTier = document.getElementById('cm-elo-tier');
    const eloBox = document.getElementById('cm-elo-box');
    if (eloSlider) { eloSlider.value = String(activeElo); eloSlider.disabled = isFull; const pct = ((activeElo - ELO_MIN) / (ELO_MAX - ELO_MIN)) * 100; eloSlider.style.setProperty('--pct', pct + '%'); }
    if (eloInput && commitInput) eloInput.value = String(activeElo);
    if (eloInput) eloInput.disabled = isFull;
    if (eloTier) eloTier.textContent = isFull ? '3600 · Locked Full' : `${activeElo} · ${getEloTierLabel(activeElo)}`;
    if (eloBox) eloBox.style.opacity = isFull ? '0.55' : '1';
  }

  function syncProfileUI() {
    document.querySelectorAll('.cm-pc').forEach(c => c.classList.toggle('on', c.dataset.prof === CFG.profile));
    const missWrap = document.getElementById('cm-miss-wrap'); if (missWrap) missWrap.style.display = CFG.profile === 'human' ? 'block' : 'none';
    const abRow = document.getElementById('cm-ab-row');
    if (abRow) { if (CFG.profile === 'full') { CFG.antiBlunder = true; const abEl = document.getElementById('cm-ab'); if (abEl) abEl.checked = true; } abRow.style.opacity = CFG.profile === 'full' ? '0.55' : '1'; }
    syncEloUI(true); syncDelays(); syncPace();
  }

  function applyProfile(key) {
    if (!PROFILES[key]) return;
    CFG.profile = key; if (key === 'full') CFG.antiBlunder = true;
    syncProfileUI(); applyEloToEngine();
    if (running) { clearInterval(loopIv); loopIv = setInterval(tick, CFG.profile === 'full' ? 140 : 220); lastBoardHash = ''; bResult = null; tick(); }
  }

  function syncDelays() {
    clampDelay();
    const fields = { delayMin: 'cm-mn', delayMax: 'cm-mx' };
    const labels = { delayMin: 'cm-mnv', delayMax: 'cm-mxv' };
    for (const [k, id] of Object.entries(fields)) { const el = document.getElementById(id); if (el) el.value = String(CFG[k]); }
    for (const [k, id] of Object.entries(labels)) { const el = document.getElementById(id); if (el) el.textContent = CFG[k] + 'ms'; }
    const ri = document.getElementById('cm-ri'); if (ri) ri.textContent = CFG.profile === 'full' ? `Full: ${FULL_MIN_DELAY}–${FULL_MAX_DELAY}ms` : `${CFG.delayMin}–${CFG.delayMax}ms`;
  }

  function syncPace() {
    document.querySelectorAll('.cm-pb').forEach(b => b.classList.toggle('on', b.dataset.p === CFG.pace));
    const p = PACE[CFG.pace] || PACE.medium;
    const pi = document.getElementById('cm-pi'); if (pi) pi.textContent = CFG.profile === 'full' ? `Full (${FULL_MIN_DELAY}–${FULL_MAX_DELAY}ms)` : `${p.min}–${p.max}ms`;
  }

  function applyPace(key) {
    const p = PACE[key]; if (!p) return;
    CFG.pace = key; CFG.delayMin = p.min; CFG.delayMax = p.max; clampDelay(); syncDelays(); syncPace();
  }

  function sw(id, key, onChange) {
    const el = document.getElementById(id); if (!el) return;
    el.checked = CFG[key];
    el.onchange = e => { CFG[key] = e.target.checked; if (onChange) onChange(e.target.checked); };
  }

  function sl(id, lbId, suf, key, onChange) {
    const el = document.getElementById(id), lb = document.getElementById(lbId); if (!el) return;
    el.value = String(CFG[key]);
    el.oninput = e => { CFG[key] = parseInt(e.target.value, 10); if (lb) lb.textContent = CFG[key] + suf; if (onChange) onChange(); };
  }

  function makeDraggable(panel, handle) {
    let dragging = false, startX = 0, startY = 0, origLeft = 0, origTop = 0;
    handle.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, input, label')) return;
      const rect = panel.getBoundingClientRect();
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      origLeft = rect.left;
      origTop = rect.top;
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
      panel.style.left = `${origLeft}px`;
      panel.style.top = `${origTop}px`;
      panel.style.transition = 'none';
      try { handle.setPointerCapture(e.pointerId); } catch (err) {}
    });
    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const maxX = Math.max(8, window.innerWidth - panel.offsetWidth - 8);
      const maxY = Math.max(8, window.innerHeight - panel.offsetHeight - 8);
      panel.style.left = `${Math.min(maxX, Math.max(8, origLeft + (e.clientX - startX)))}px`;
      panel.style.top = `${Math.min(maxY, Math.max(8, origTop + (e.clientY - startY)))}px`;
    });
    const stopDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      panel.style.transition = '';
      try { handle.releasePointerCapture(e.pointerId); } catch (err) {}
    };
    window.addEventListener('pointerup', stopDrag);
    window.addEventListener('pointercancel', stopDrag);
  }

  function buildUI() {
    try {
      if (document.getElementById('cm-fab')) return;
      clampDelay();

      const S = document.createElement('style');
      S.id = 'cm-style';
      S.textContent = `
        @keyframes cmIn{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}

        :root{
          --cm-bg:#09090e;
          --cm-surf:#0f0f16;
          --cm-surf2:#141420;
          --cm-border:rgba(255,255,255,.055);
          --cm-border2:rgba(255,255,255,.09);
          --cm-acc:#7c5cf0;
          --cm-acc-dim:rgba(124,92,240,.13);
          --cm-acc-glow:rgba(124,92,240,.26);
          --cm-tx:#e2e2e8;
          --cm-tx2:#8b8b9a;
          --cm-tx3:#4f4f60;
          --cm-r:10px;
          --cm-rs:7px;
        }

        #cm-fab{
          position:fixed;bottom:22px;right:22px;z-index:2147483647;
          width:44px;height:44px;border-radius:12px;
          background:var(--cm-surf);border:1px solid var(--cm-border2);
          box-shadow:0 8px 24px rgba(0,0,0,.6);
          display:flex;align-items:center;justify-content:center;
          cursor:pointer;user-select:none;
          transition:border-color .18s,transform .16s ease;
          -webkit-tap-highlight-color:transparent;
          will-change:transform;
        }
        #cm-fab:hover{border-color:var(--cm-acc-glow)}
        #cm-fab:active{transform:scale(.93)}
        #cm-fab svg{width:20px;height:20px;color:#9d84f5;transition:color .18s}
        #cm-fab.open{border-color:var(--cm-acc-glow)}
        #cm-fab.open svg{color:#b8a0ff}

        #cm-panel{
          position:fixed;bottom:76px;right:16px;z-index:2147483646;
          width:300px;
          background:var(--cm-bg);
          border:1px solid var(--cm-border2);
          border-radius:4px;
          box-shadow:0 20px 50px rgba(0,0,0,.78);
          font-family:system-ui,-apple-system,"Segoe UI",Helvetica,sans-serif;
          font-size:12px;line-height:1.5;color:var(--cm-tx);
          opacity:0;transform:translate3d(0,8px,0) scale(.98);pointer-events:none;
          transition:opacity .18s ease,transform .2s ease;
          overflow:hidden;
          will-change:transform,opacity;
        }
        #cm-panel.on{opacity:1;transform:translate3d(0,0,0) scale(1);pointer-events:auto}

        /* Compact Mini-Bar when minimized */
        #cm-panel.minimized{
          width:auto;min-width:198px;max-width:92vw;
          border-radius:999px;
          background:rgba(14,14,21,.96);
          border:1px solid var(--cm-border2);
          box-shadow:0 12px 32px rgba(0,0,0,.75);
          overflow:visible;
        }
        #cm-panel.minimized::before,#cm-panel.minimized::after{display:none}
        #cm-panel.minimized .cm-hd,
        #cm-panel.minimized .cm-tele,
        #cm-panel.minimized #cm-mate-rush-btn,
        #cm-panel.minimized .cm-body,
        #cm-panel.minimized .cm-foot{display:none}
        #cm-panel:not(.minimized) #cm-mini-bar{display:none}

        #cm-mini-bar{
          display:flex;align-items:center;gap:8px;
          padding:6px 10px 6px 12px;
          cursor:grab;user-select:none;touch-action:none;
        }
        #cm-mini-bar:active{cursor:grabbing}
        #cm-mini-dot{
          width:7px;height:7px;border-radius:50%;
          background:var(--cm-tx3);flex-shrink:0;
          transition:background .2s,box-shadow .2s;
        }
        #cm-mini-dot.on{
          background:#7c5cf0;
          box-shadow:0 0 8px rgba(124,92,240,.75);
        }
        #cm-mini-val{
          font-size:11.5px;font-weight:700;color:var(--cm-tx);
          font-variant-numeric:tabular-nums;
          white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
          max-width:135px;
        }
        .cm-mini-btn{
          width:26px;height:26px;border-radius:50%;
          background:var(--cm-surf2);border:1px solid var(--cm-border2);
          color:var(--cm-tx);display:inline-flex;align-items:center;justify-content:center;
          cursor:pointer;flex-shrink:0;
          transition:background .15s,border-color .15s,color .15s;
          -webkit-tap-highlight-color:transparent;
        }
        .cm-mini-btn:hover{border-color:rgba(124,92,240,.45);color:#c4b0ff}
        .cm-mini-btn:active{transform:scale(.92)}

        #cm-panel::before,#cm-panel::after{
          content:'';position:absolute;width:10px;height:10px;
          border-color:rgba(91,142,245,.55);border-style:solid;
          z-index:2;pointer-events:none
        }
        #cm-panel::before{top:-1px;left:-1px;border-width:1.5px 0 0 1.5px}
        #cm-panel::after{bottom:-1px;right:-1px;border-width:0 1.5px 1.5px 0}

        .cm-hd{
          display:flex;align-items:center;justify-content:space-between;
          padding:11px 13px 10px;
          border-bottom:1px solid var(--cm-border);
          background:linear-gradient(to bottom,rgba(124,92,240,.055),transparent);
          cursor:grab;user-select:none;touch-action:none;
        }
        .cm-hd:active{cursor:grabbing}
        .cm-brand{display:flex;align-items:center;gap:9px}
        .cm-brand-icon{
          width:26px;height:26px;border-radius:0;
          background:transparent;border:none;
          display:flex;align-items:center;justify-content:center;
          position:relative
        }
        .cm-brand-icon::before,.cm-brand-icon::after{
          content:'';position:absolute;width:7px;height:7px;
          border-color:var(--cm-acc);border-style:solid;
          opacity:.7
        }
        .cm-brand-icon::before{top:0;left:0;border-width:1.5px 0 0 1.5px}
        .cm-brand-icon::after{bottom:0;right:0;border-width:0 1.5px 1.5px 0}
        .cm-brand-icon svg{width:14px;height:14px;color:var(--cm-acc)}
        .cm-brand-name{font-size:13px;font-weight:650;letter-spacing:-.3px;color:var(--cm-tx)}
        .cm-badge{
          font-size:8.5px;font-weight:700;letter-spacing:.8px;
          color:var(--cm-acc);background:var(--cm-acc-dim);
          border:1px solid rgba(124,92,240,.22);
          padding:1.5px 5px;border-radius:4px
        }
        .cm-hd-right{display:flex;align-items:center;gap:7px}
        #cm-dot{width:6px;height:6px;border-radius:50%;background:var(--cm-tx3);transition:background .2s,box-shadow .2s}
        #cm-dot.on{background:#7c5cf0;box-shadow:0 0 8px rgba(124,92,240,.65)}
        #cm-min-btn{width:22px;height:22px;border-radius:5px;background:var(--cm-surf2);border:1px solid var(--cm-border2);color:var(--cm-tx2);font-size:11px;font-weight:700;cursor:pointer}

        .cm-tele{
          display:grid;grid-template-columns:72px 1fr;
          border-bottom:1px solid var(--cm-border)
        }
        .cm-tele-cell{padding:8px 12px}
        .cm-tele-cell+.cm-tele-cell{border-left:1px solid var(--cm-border)}
        .cm-tele-lbl{font-size:9px;font-weight:600;letter-spacing:.5px;color:var(--cm-tx3);text-transform:uppercase;display:block;margin-bottom:2px}
        #cm-eval{font-size:13px;font-weight:700;color:var(--cm-tx2);font-variant-numeric:tabular-nums}
        #cm-statusbar{font-size:10.5px;color:var(--cm-tx2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block}

        #cm-mate-rush-btn{
          display:flex;align-items:center;justify-content:center;gap:7px;
          width:calc(100% - 28px);margin:10px 14px 2px;
          padding:9px 14px;
          background:rgba(239,68,68,.08);
          border:1px solid rgba(239,68,68,.22);
          border-radius:var(--cm-r);
          color:#fca5a5;font-size:11.5px;font-weight:650;letter-spacing:-.1px;
          cursor:pointer;
          transition:background .18s,border-color .18s;
          -webkit-tap-highlight-color:transparent
        }
        #cm-mate-rush-btn:hover{background:rgba(239,68,68,.14);border-color:rgba(239,68,68,.38)}
        #cm-mate-rush-btn:active{transform:scale(.98)}
        #cm-mate-rush-btn svg{width:14px;height:14px;flex-shrink:0}

        .cm-body{display:flex;min-height:0}

        .cm-nav{
          width:72px;flex-shrink:0;
          background:var(--cm-surf);
          border-right:1px solid var(--cm-border);
          padding:8px 0;display:flex;flex-direction:column;gap:1px
        }
        .cm-nb{
          display:flex;flex-direction:column;align-items:center;gap:3px;
          padding:8px 4px;margin:0 5px;border-radius:var(--cm-rs);
          color:var(--cm-tx3);font-size:9.5px;font-weight:600;letter-spacing:.1px;
          cursor:pointer;border:none;background:transparent;
          transition:background .15s,color .15s;-webkit-tap-highlight-color:transparent
        }
        .cm-nb svg{width:15px;height:15px;stroke-width:1.6}
        .cm-nb:hover{color:var(--cm-tx2);background:rgba(255,255,255,.04)}
        .cm-nb.on{color:var(--cm-acc);background:var(--cm-acc-dim)}

        .cm-content{flex:1;min-width:0;max-height:400px;overflow-y:auto;overflow-x:hidden;scrollbar-width:none}
        .cm-content::-webkit-scrollbar{display:none}
        .cm-pane{display:none;padding:12px 13px 14px;animation:cmIn .16s ease-out both}
        .cm-pane.on{display:block}

        .cm-sec{font-size:9.5px;font-weight:650;letter-spacing:.5px;color:var(--cm-tx3);text-transform:uppercase;margin:12px 0 7px;padding-bottom:4px;border-bottom:1px solid var(--cm-border)}
        .cm-sec:first-child{margin-top:0}

        .cm-profs{display:flex;flex-direction:column;gap:4px;margin-bottom:8px}
        .cm-pc{
          width:100%;text-align:left;
          background:var(--cm-surf);border:1px solid var(--cm-border);
          border-radius:3px;padding:8px 10px;cursor:pointer;
          transition:background .15s,border-color .15s;-webkit-tap-highlight-color:transparent;
          position:relative
        }
        .cm-pc:hover{background:var(--cm-surf2);border-color:var(--cm-border2)}
        .cm-pc.on{background:var(--cm-acc-dim);border-color:rgba(91,142,245,.35)}
        .cm-pc.on::before,.cm-pc.on::after{
          content:'';position:absolute;width:7px;height:7px;
          border-color:rgba(91,142,245,.7);border-style:solid
        }
        .cm-pc.on::before{top:-1px;left:-1px;border-width:1.5px 0 0 1.5px}
        .cm-pc.on::after{bottom:-1px;right:-1px;border-width:0 1.5px 1.5px 0}
        .cm-pc-h{display:flex;align-items:center;justify-content:space-between;margin-bottom:2px}
        .cm-pc-name{font-size:11px;font-weight:650;color:var(--cm-tx)}
        .cm-pc.on .cm-pc-name{color:#a8c4ff}
        .cm-pc-tag{font-size:8.5px;font-weight:700;letter-spacing:.4px;color:var(--cm-tx3);background:rgba(255,255,255,.05);border:1px solid var(--cm-border);padding:1px 5px;border-radius:3px}
        .cm-pc.on .cm-pc-tag{color:#5b8ef5;background:rgba(91,142,245,.1);border-color:rgba(91,142,245,.25)}
        .cm-pc-desc{font-size:10px;color:var(--cm-tx3);line-height:1.35}
        .cm-pc.on .cm-pc-desc{color:var(--cm-tx2)}

        .cm-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 0;border-bottom:1px solid var(--cm-border)}
        .cm-row:last-child{border-bottom:none}
        .cm-rl{font-size:11.5px;font-weight:600;color:var(--cm-tx);display:block}
        .cm-rs{font-size:10px;color:var(--cm-tx3);display:block;margin-top:1px}

        .sw{position:relative;width:34px;height:18px;display:inline-block;flex-shrink:0;-webkit-tap-highlight-color:transparent}
        .sw input{opacity:0;width:0;height:0;position:absolute}
        .sl{position:absolute;cursor:pointer;inset:0;background:var(--cm-surf2);border:1px solid var(--cm-border2);border-radius:999px;transition:background .18s,border-color .18s}
        .sl:before{content:'';position:absolute;height:12px;width:12px;left:2px;top:2px;background:var(--cm-tx3);border-radius:50%;transition:transform .18s ease,background .18s}
        .sw input:checked+.sl{background:rgba(124,92,240,.28);border-color:rgba(124,92,240,.52)}
        .sw input:checked+.sl:before{transform:translateX(16px);background:#b8a0ff}

        .cm-elo-wrap{background:var(--cm-surf);border:1px solid var(--cm-border);border-radius:var(--cm-r);padding:10px 11px;margin-bottom:8px}
        .cm-elo-top{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;gap:8px}
        .cm-elo-label{font-size:11px;font-weight:650;color:var(--cm-tx)}
        .cm-elo-tier{font-size:9.5px;color:var(--cm-acc);display:block;margin-top:1px;font-weight:600}
        #cm-elo-in{width:62px;background:var(--cm-bg);border:1px solid rgba(124,92,240,.32);border-radius:6px;color:var(--cm-tx);font-size:12px;font-weight:700;text-align:center;padding:3.5px 4px;outline:none;font-variant-numeric:tabular-nums}
        #cm-elo-in:focus{border-color:var(--cm-acc)}
        #cm-elo-in:disabled{opacity:.4;cursor:not-allowed}
        .cm-elo-presets{display:grid;grid-template-columns:repeat(4,1fr);gap:3px;margin-top:8px}
        .cm-ep{background:var(--cm-bg);border:1px solid var(--cm-border);border-radius:5px;color:var(--cm-tx3);font-size:9.5px;font-weight:600;padding:4px 2px;cursor:pointer}
        .cm-ep:hover{color:var(--cm-tx);border-color:var(--cm-border2)}

        input[type=range]{width:100%;height:3px;cursor:pointer;-webkit-appearance:none;appearance:none;background:linear-gradient(to right,var(--cm-acc) 0%,var(--cm-acc) var(--pct,0%),var(--cm-surf2) var(--pct,0%),var(--cm-surf2) 100%);border-radius:999px;outline:none;touch-action:none;display:block}
        input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:13px;height:13px;border-radius:50%;background:#9d84f5;border:2px solid var(--cm-bg);cursor:pointer}
        input[type=range]:disabled::-webkit-slider-thumb{opacity:.3;cursor:not-allowed}

        .cm-slr{padding:7px 0;border-bottom:1px solid var(--cm-border)}
        .cm-slr:last-child{border-bottom:none}
        .cm-slr-top{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}
        .cm-slr-lbl{font-size:11px;font-weight:600;color:var(--cm-tx)}
        .cm-slr-val{font-size:11px;font-weight:700;color:var(--cm-acc);font-variant-numeric:tabular-nums}

        .cm-pace{display:grid;grid-template-columns:repeat(3,1fr);gap:4px;margin-top:7px}
        .cm-pb{background:var(--cm-surf);border:1px solid var(--cm-border);border-radius:var(--cm-rs);color:var(--cm-tx3);font-size:10.5px;font-weight:650;padding:7px 4px;cursor:pointer}
        .cm-pb:hover{color:var(--cm-tx);border-color:var(--cm-border2)}
        .cm-pb.on{background:var(--cm-acc-dim);border-color:rgba(124,92,240,.38);color:#c4b0ff}

        .cm-box{background:var(--cm-surf);border:1px solid var(--cm-border);border-radius:var(--cm-rs);padding:8px 10px;font-size:10px;color:var(--cm-tx3);margin-bottom:5px;line-height:1.5}
        .cm-box:last-child{margin-bottom:0}
        .cm-box-h{font-size:10.5px;font-weight:650;color:var(--cm-tx2);margin-bottom:3px}
        .cm-box-note{font-size:9.5px;color:var(--cm-tx3);margin-top:3px;padding-top:3px;border-top:1px solid var(--cm-border)}
        .cm-stat{font-size:10.5px;font-weight:700;color:var(--cm-acc);font-variant-numeric:tabular-nums}

        .cm-foot{padding:8px 14px;border-top:1px solid var(--cm-border);font-size:9.5px;color:var(--cm-tx3);text-align:center;background:var(--cm-surf)}
      `;
      (document.head || document.documentElement).appendChild(S);

      const panel = document.createElement('div');
      panel.id = 'cm-panel';
      panel.innerHTML = `
        <div id="cm-mini-bar" title="Geser bar ini">
          <span id="cm-mini-dot"></span>
          <span id="cm-mini-val">Stopped</span>
          <button type="button" class="cm-mini-btn" id="cm-mini-toggle" title="Start">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>
          </button>
          <button type="button" class="cm-mini-btn" id="cm-mini-gear" title="Open Settings">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
          </button>
        </div>

        <div class="cm-hd" id="cm-drag-hd">
          <div class="cm-brand">
            <div class="cm-brand-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M5 20h14M12 4c-1.1 0-2 .9-2 2 0 .74.4 1.38 1 1.72V9H9l-2 5h10l-2-5h-2V7.72c.6-.34 1-.98 1-1.72 0-1.1-.9-2-2-2z" stroke-linecap="round" stroke-linejoin="round"/><rect x="7" y="17" width="10" height="2.6" rx="1.3" fill="currentColor" opacity=".35" stroke="none"/></svg>
            </div>
            <span class="cm-brand-name">ChessMint</span>
            <span class="cm-badge">PRO</span>
          </div>
          <div class="cm-hd-right">
            <span id="cm-dot"></span>
            <button type="button" id="cm-min-btn" title="Minimize">_</button>
          </div>
        </div>

        <div class="cm-tele">
          <div class="cm-tele-cell">
            <span class="cm-tele-lbl">Eval</span>
            <span id="cm-eval">—</span>
          </div>
          <div class="cm-tele-cell">
            <span class="cm-tele-lbl">Status</span>
            <span id="cm-statusbar">Idle</span>
          </div>
        </div>

        <button id="cm-mate-rush-btn" type="button">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/>
          </svg>
          Mate Rush
        </button>

        <div class="cm-body">
          <nav class="cm-nav">
            <button class="cm-nb on" data-t="engine" type="button">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="3"/><path d="M19.07 4.93l-1.41 1.41M4.93 4.93l1.41 1.41M12 2v2m0 16v2m7.07-5.07l-1.41-1.41M4.93 19.07l1.41-1.41M2 12h2m16 0h2" stroke-linecap="round"/></svg>
              Engine
            </button>
            <button class="cm-nb" data-t="auto" type="button">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><polygon points="5,3 19,12 5,21"/></svg>
              Auto
            </button>
            <button class="cm-nb" data-t="sliders" type="button">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/><circle cx="8" cy="6" r="2" fill="currentColor" stroke="none"/><circle cx="16" cy="12" r="2" fill="currentColor" stroke="none"/><circle cx="10" cy="18" r="2" fill="currentColor" stroke="none"/></svg>
              Params
            </button>
            <button class="cm-nb" data-t="info" type="button">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="8" stroke-linecap="round" stroke-width="2.5"/><line x1="12" y1="12" x2="12" y2="16" stroke-linecap="round"/></svg>
              Info
            </button>
          </nav>

          <div class="cm-content">
            <div class="cm-pane on" data-p="engine">
              <div class="cm-row">
                <div><span class="cm-rl">Engine</span><span class="cm-rs">Analysis loop &amp; eval</span></div>
                <label class="sw"><input type="checkbox" id="cm-eng"><span class="sl"></span></label>
              </div>
              <div class="cm-sec">Profile</div>
              <div class="cm-profs">
                <button type="button" class="cm-pc on" data-prof="human">
                  <div class="cm-pc-h"><span class="cm-pc-name">Human Priority</span><span class="cm-pc-tag">SUPER SAFE</span></div>
                  <div class="cm-pc-desc">Safe mode, natural miss 1–4 sesuai Elo</div>
                </button>
                <button type="button" class="cm-pc" data-prof="stockfish">
                  <div class="cm-pc-h"><span class="cm-pc-name">Stockfish</span><span class="cm-pc-tag">ELO ENGINE</span></div>
                  <div class="cm-pc-desc">Engine murni, ikuti Target Elo 100–3600</div>
                </button>
                <button type="button" class="cm-pc" data-prof="full">
                  <div class="cm-pc-h"><span class="cm-pc-name">Full Mode</span><span class="cm-pc-tag">MAX 3600</span></div>
                  <div class="cm-pc-desc">Anti miss, anti blunder, anti celah raja</div>
                </button>
              </div>
              <div class="cm-sec">Target Elo</div>
              <div class="cm-elo-wrap" id="cm-elo-box">
                <div class="cm-elo-top">
                  <div>
                    <span class="cm-elo-label">Kekuatan Engine</span>
                    <span class="cm-elo-tier" id="cm-elo-tier">${CFG.elo} · ${getEloTierLabel(CFG.elo)}</span>
                  </div>
                  <input type="number" id="cm-elo-in" min="${ELO_MIN}" max="${ELO_MAX}" step="50" value="${CFG.elo}">
                </div>
                <input type="range" id="cm-elo-r" min="${ELO_MIN}" max="${ELO_MAX}" step="50" value="${CFG.elo}">
                <div class="cm-elo-presets">
                  <button type="button" class="cm-ep" data-elo="400">400</button>
                  <button type="button" class="cm-ep" data-elo="1200">1200</button>
                  <button type="button" class="cm-ep" data-elo="2000">2000</button>
                  <button type="button" class="cm-ep" data-elo="3200">3200</button>
                </div>
              </div>
              <div class="cm-row" id="cm-ab-row">
                <div><span class="cm-rl">Anti Blunder</span><span class="cm-rs">Proteksi dari keculik &amp; mat paksa</span></div>
                <label class="sw"><input type="checkbox" id="cm-ab"><span class="sl"></span></label>
              </div>
              <div class="cm-row">
                <div><span class="cm-rl">Analisis Musuh</span><span class="cm-rs">Bracket rencana bidak lawan</span></div>
                <label class="sw"><input type="checkbox" id="cm-en"><span class="sl"></span></label>
              </div>
              <div class="cm-slr" id="cm-miss-wrap">
                <div class="cm-slr-top"><span class="cm-slr-lbl">Miss Level</span><span class="cm-slr-val" id="cm-mlv">M${CFG.missLevel}</span></div>
                <input type="range" id="cm-ml" min="1" max="4" step="1" value="${CFG.missLevel}">
              </div>
            </div>

            <div class="cm-pane" data-p="auto">
              <div class="cm-row">
                <div><span class="cm-rl">Auto Move</span><span class="cm-rs">Tap otomatis saat giliran kamu</span></div>
                <label class="sw"><input type="checkbox" id="cm-am"><span class="sl"></span></label>
              </div>
              <div class="cm-sec">Kecepatan</div>
              <div class="cm-pace">
                <button class="cm-pb" data-p="fast" type="button">Fast</button>
                <button class="cm-pb on" data-p="medium" type="button">Medium</button>
                <button class="cm-pb" data-p="human" type="button">Human</button>
              </div>
              <div style="margin-top:9px">
                <div class="cm-box"><span class="cm-box-h">Range aktif</span><div><span class="cm-stat" id="cm-pi">${PACE.medium.min}–${PACE.medium.max}ms</span></div></div>
                <div class="cm-box"><span class="cm-box-h">Batas sistem</span><div><span class="cm-stat">${SAFE_MIN}–${SAFE_MAX}ms</span> &nbsp;·&nbsp; Cooldown <span class="cm-stat">${COOLDOWN}ms</span></div></div>
              </div>
            </div>

            <div class="cm-pane" data-p="sliders">
              <div class="cm-sec">Delay Manual</div>
              <div class="cm-slr">
                <div class="cm-slr-top"><span class="cm-slr-lbl">Min</span><span class="cm-slr-val" id="cm-mnv">${CFG.delayMin}ms</span></div>
                <input type="range" id="cm-mn" min="${SAFE_MIN}" max="${SAFE_MAX}" step="100" value="${CFG.delayMin}">
              </div>
              <div class="cm-slr">
                <div class="cm-slr-top"><span class="cm-slr-lbl">Max</span><span class="cm-slr-val" id="cm-mxv">${CFG.delayMax}ms</span></div>
                <input type="range" id="cm-mx" min="${SAFE_MIN}" max="${SAFE_MAX}" step="100" value="${CFG.delayMax}">
              </div>
              <div class="cm-box" style="margin-top:7px">Range: <span class="cm-stat" id="cm-ri">${CFG.delayMin}–${CFG.delayMax}ms</span></div>
              <div class="cm-sec">Engine Params</div>
              <div class="cm-slr">
                <div class="cm-slr-top"><span class="cm-slr-lbl">Depth</span><span class="cm-slr-val" id="cm-dv">${CFG.depth}</span></div>
                <input type="range" id="cm-d" min="5" max="20" value="${CFG.depth}">
              </div>
              <div class="cm-slr">
                <div class="cm-slr-top"><span class="cm-slr-lbl">Movetime</span><span class="cm-slr-val" id="cm-mtv">${CFG.movetime}ms</span></div>
                <input type="range" id="cm-mt" min="300" max="2000" step="50" value="${CFG.movetime}">
              </div>
              <div class="cm-slr">
                <div class="cm-slr-top"><span class="cm-slr-lbl">MultiPV (bracket musuh)</span><span class="cm-slr-val" id="cm-pv">${CFG.multiPV}</span></div>
                <input type="range" id="cm-pvr" min="1" max="5" value="${CFG.multiPV}">
              </div>
            </div>

            <div class="cm-pane" data-p="info">
              <div class="cm-sec">Mate Rush</div>
              <div class="cm-box">
                <div class="cm-box-h">Cara kerja</div>
                Mencari forced mate dan mengeksekusi langkahnya otomatis tanpa mematikan mode saat urutan langkah berganti.
                <div class="cm-box-note">Bracket merah saat Mate Rush aktif.</div>
              </div>
              <div class="cm-sec">Highlight Legend</div>
              <div class="cm-box">
                <div style="display:flex;flex-direction:column;gap:7px;font-size:10.5px">
                  <div style="display:flex;align-items:center;gap:9px">
                    <span style="display:inline-block;width:12px;height:12px;border:1.5px solid #5b8ef5;border-radius:2px;flex-shrink:0"></span>
                    <span>Biru — best move + % confidence</span>
                  </div>
                  <div style="display:flex;align-items:center;gap:9px">
                    <span style="display:inline-block;width:12px;height:12px;border:1.5px solid #ef4444;border-radius:2px;flex-shrink:0"></span>
                    <span>Merah — Mate Rush aktif</span>
                  </div>
                  <div style="display:flex;align-items:center;gap:9px">
                    <span style="display:inline-block;width:12px;height:12px;border:1.5px solid #94a3b8;border-radius:2px;flex-shrink:0"></span>
                    <span>Abu — rencana bidak lawan</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="cm-foot">Gunakan untuk latihan bot / unrated saja</div>
      `;
      (document.body || document.documentElement).appendChild(panel);

      const fab = document.createElement('button');
      fab.id = 'cm-fab'; fab.type = 'button';
      fab.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 20h14M12 4c-1.1 0-2 .9-2 2 0 .74.4 1.38 1 1.72V9H9l-2 5h10l-2-5h-2V7.72c.6-.34 1-.98 1-1.72 0-1.1-.9-2-2-2z"/><rect x="7" y="17" width="10" height="2.6" rx="1.3" fill="currentColor" opacity=".35" stroke="none"/></svg>`;
      fab.addEventListener('click', ev => {
        ev.preventDefault(); ev.stopPropagation();
        const isOpen = panel.classList.toggle('on');
        panel.classList.remove('minimized');
        const mb = document.getElementById('cm-min-btn');
        if (mb) mb.textContent = '_';
        fab.classList.toggle('open', isOpen);
      });
      (document.body || document.documentElement).appendChild(fab);

      document.getElementById('cm-min-btn').addEventListener('click', ev => {
        ev.preventDefault(); ev.stopPropagation();
        panel.classList.add('minimized');
      });

      document.getElementById('cm-mini-toggle').addEventListener('click', ev => {
        ev.preventDefault(); ev.stopPropagation();
        if (running) stopLoop();
        else startLoop();
      });

      document.getElementById('cm-mini-gear').addEventListener('click', ev => {
        ev.preventDefault(); ev.stopPropagation();
        panel.classList.remove('minimized');
        panel.classList.add('on');
        fab.classList.add('open');
      });

      makeDraggable(panel, document.getElementById('cm-drag-hd'));
      makeDraggable(panel, document.getElementById('cm-mini-bar'));

      document.querySelectorAll('.cm-nb').forEach(b => {
        b.onclick = () => {
          document.querySelectorAll('.cm-nb').forEach(x => x.classList.remove('on'));
          document.querySelectorAll('.cm-pane').forEach(x => x.classList.remove('on'));
          b.classList.add('on');
          const pane = panel.querySelector(`.cm-pane[data-p="${b.dataset.t}"]`);
          if (pane) pane.classList.add('on');
        };
      });

      document.getElementById('cm-mate-rush-btn').onclick = () => toggleMateRush();
      document.querySelectorAll('.cm-pc').forEach(c => { c.onclick = () => applyProfile(c.dataset.prof); });
      document.getElementById('cm-eng').onchange = e => (e.target.checked ? startLoop() : stopLoop());

      const setEloValue = (val, commitInput = true) => {
        CFG.elo = clampElo(val);
        syncEloUI(commitInput);
        applyEloToEngine();
        if (running) { lastBoardHash = ''; bResult = null; tick(); }
      };
      const eloSlider = document.getElementById('cm-elo-r');
      const eloInput = document.getElementById('cm-elo-in');
      if (eloSlider) eloSlider.oninput = e => setEloValue(e.target.value, true);
      if (eloInput) {
        eloInput.oninput = e => { const r = parseInt(e.target.value, 10); if (!isNaN(r)) { CFG.elo = clampElo(r); syncEloUI(false); } };
        eloInput.onchange = e => setEloValue(e.target.value, true);
        eloInput.onblur = e => setEloValue(e.target.value, true);
      }
      document.querySelectorAll('.cm-ep').forEach(btn => { btn.onclick = () => setEloValue(btn.dataset.elo, true); });

      const mlEl = document.getElementById('cm-ml'), mlvEl = document.getElementById('cm-mlv');
      if (mlEl) { mlEl.value = String(CFG.missLevel); mlEl.oninput = e => { CFG.missLevel = parseInt(e.target.value, 10); if (mlvEl) mlvEl.textContent = 'M' + CFG.missLevel; }; }

      sw('cm-ab', 'antiBlunder', () => {
        if (CFG.profile === 'full') { CFG.antiBlunder = true; const el = document.getElementById('cm-ab'); if (el) el.checked = true; }
        if (running) { lastBoardHash = ''; bResult = null; tick(); }
      });
      sw('cm-en', 'showEnemy', v => {
        if (!v) {
          clearTimeout(enemyTmr); clearTimeout(enemyWatchdog); clearArrows('enemy');
          lastEnemyMoves = []; lastEnemyBoardKey = ''; enemyAnalyzedForBoard = '';
        } else if (running) {
          lastEnemyBoardKey = ''; enemyAnalyzedForBoard = '';
          const cf = getFen(); if (cf) askEnemy(cf);
        }
      });
      sw('cm-am', 'autoMove', v => {
        if (!v) {
          clearTimeout(moveTmr); clearTimeout(retryTmr); autoMovePending = false;
        } else if (running && isMyTurn(getFen())) {
          autoMovePending = false; lastMovedBoard = '';
          if (bResult && isMyTurn(bResult.fen)) scheduleAutoMove(bResult.mv, getFen(), getProfileTag(bResult.info));
          else { lastBoardHash = ''; tick(); }
        }
      });

      sl('cm-d', 'cm-dv', '', 'depth');
      sl('cm-mt', 'cm-mtv', 'ms', 'movetime');
      sl('cm-pvr', 'cm-pv', '', 'multiPV');

      ['cm-mn', 'cm-mx'].forEach(id => {
        const el = document.getElementById(id); if (!el) return;
        const key = id === 'cm-mn' ? 'delayMin' : 'delayMax';
        el.oninput = e => { CFG[key] = parseInt(e.target.value, 10); syncDelays(); };
      });

      document.querySelectorAll('.cm-pb').forEach(b => { b.onclick = () => applyPace(b.dataset.p); });

      document.querySelectorAll('input[type=range]').forEach(r => {
        const upd = () => { const pct = ((r.value - r.min) / (r.max - r.min)) * 100; r.style.setProperty('--pct', pct + '%'); };
        r.addEventListener('input', upd); upd();
      });

      syncProfileUI();
      syncRunningUI(false);
    } catch (e) {}
  }

  function log(m) { try { console.log('[CM]', m); } catch (e) {} }

  function init() { buildUI(); initEngine().catch(() => {}); log('Ready v3.2'); }

  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', init); } else { init(); }
})();
