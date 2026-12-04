(() => {
  'use strict';

  const STORAGE_KEY = 'shift_calendar_app_v1';

  const DEFAULT_SHIFTS = [
    { id: 'work_0820', name: '08-20', short: '上班', category: 'work', start: '08:00', end: '20:00', overnight: false, otHours: 4, color: '#2563EB' },
    { id: 'work_0818', name: '08-18', short: '08-18', category: 'work', start: '08:00', end: '18:00', overnight: false, otHours: 2, color: '#1E3A8A' },
    { id: 'work_0816', name: '08-16', short: '08-16', category: 'work', start: '08:00', end: '16:00', overnight: false, otHours: 0, color: '#0E7490' },
    { id: 'work_2008', name: '20-08', short: '20-08', category: 'work', start: '20:00', end: '08:00', overnight: true, otHours: 4, color: '#6D4FA1' },
    { id: 'work_half', name: '半天', short: '半天', category: 'work', start: '08:00', end: '12:00', overnight: false, otHours: 0, color: '#BFDBFE', textColor: '#1E3A8A' },
    { id: 'work_train', name: '常訓', short: '常訓', category: 'work', start: '08:00', end: '17:00', overnight: false, otHours: 0, color: '#64748B' },
    { id: 'work_trip', name: '出差', short: '出差', category: 'work', start: '08:00', end: '17:00', overnight: false, otHours: 0, color: '#7D5A3C' },
    { id: 'off_rotate', name: '輪休', short: '輪休', category: 'off', start: '', end: '', overnight: false, otHours: 0, color: '#15803D' },
    { id: 'off_leave', name: '休假', short: '休假', category: 'off', start: '', end: '', overnight: false, otHours: 0, color: '#C2410C' },
    { id: 'off_comp', name: '補休', short: '補休', category: 'off', start: '', end: '', overnight: false, otHours: 0, color: '#FBBF24', textColor: '#78350F' }
  ];

  const todayDate = new Date();
  const formatYMD = (d) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const DEFAULT_SETTINGS = {
    workDays: 4,
    offDays: 2,
    anchorDate: `${todayDate.getFullYear()}-${String(todayDate.getMonth() + 1).padStart(2, '0')}-01`,
    defaultWorkShiftId: 'work_0820',
    defaultOffShiftId: 'off_rotate',
    otRate: 245,
    rateRules: [{ effectiveMonth: '2020-01', rate: 245 }],
    otMaxHours: 80,
    otMaxPay: 19000,
    dailyOtCap: 4,
    gasUrl: '',
    calendarName: '班表',
    syncToken: '',
    shareEmail: ''
  };

  let state = loadState();
  let viewYear = todayDate.getFullYear();
  let viewMonth = todayDate.getMonth(); // 0-11
  let activeBrush = null; // null(檢視模式) | shiftId | '__DETAIL__' | '__ERASE__'
  let isPainting = false;
  let lastPaintedKey = null;
  let activeDetailDateKey = null;
  let toastTimer = null;

  function isLightHexColor(hex) {
    const clean = String(hex || '').replace('#', '').trim();
    if (!/^[0-9a-fA-F]{6}$/.test(clean)) return false;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) > 170;
  }

  function shiftTextColor(s) {
    if (s && s.textColor) return s.textColor;
    if (s && isLightHexColor(s.color)) return '#0F172A';
    return '#FFFFFF';
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        let shifts = Array.isArray(parsed.shifts) && parsed.shifts.length ? parsed.shifts : structuredClone(DEFAULT_SHIFTS);
        const entries = parsed.entries && typeof parsed.entries === 'object' ? parsed.entries : {};

        // 向下相容遷移：將舊版獨立「停休」班別轉成停休印章，並補上「半天 4h」
        if (shifts.some((s) => s.id === 'work_recall')) {
          shifts = shifts.filter((s) => s.id !== 'work_recall');
          Object.keys(entries).forEach((k) => {
            if (entries[k] && entries[k].shiftId === 'work_recall') {
              entries[k].shiftId = 'work_0820';
              entries[k].isRecall = true;
            }
          });
        }
        if (!shifts.some((s) => s.id === 'work_half')) {
          const halfShift = DEFAULT_SHIFTS.find((s) => s.id === 'work_half');
          const insertIdx = Math.min(4, shifts.length);
          shifts.splice(insertIdx, 0, structuredClone(halfShift));
        } else {
          shifts.forEach((s) => {
            if (s.id === 'work_half' && (s.name === '半天 4h' || s.short === '半天4h')) {
              s.name = '半天';
              s.short = '半天';
            }
          });
        }
        // 統一將 20-08 名稱精簡並排在半天前面，以及將 08-20 預設簡稱更新為「上班」
        shifts.forEach((s) => {
          if (s.id === 'work_2008' && (s.name === '夜班 20-08' || s.short === '夜20-08')) {
            s.name = '20-08';
            s.short = '20-08';
          }
          if (s.id === 'work_0820' && s.short === '08-20') {
            s.short = '上班';
          }
        });
        const idxHalf = shifts.findIndex((s) => s.id === 'work_half');
        const idxNight = shifts.findIndex((s) => s.id === 'work_2008');
        if (idxHalf >= 0 && idxNight > idxHalf) {
          const [nightItem] = shifts.splice(idxNight, 1);
          shifts.splice(idxHalf, 0, nightItem);
        }

        // 自動補齊「常訓」與「出差」（若使用者未自行建立同名班別）
        ['work_train', 'work_trip'].forEach((defId) => {
          const defObj = DEFAULT_SHIFTS.find((s) => s.id === defId);
          if (!defObj) return;
          const exists = shifts.some((s) => s.id === defId || s.name === defObj.name);
          if (!exists) {
            const firstOffIdx = shifts.findIndex((s) => s.category === 'off');
            if (firstOffIdx >= 0) {
              shifts.splice(firstOffIdx, 0, structuredClone(defObj));
            } else {
              shifts.push(structuredClone(defObj));
            }
          }
        });

        const settingsObj = { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) };

        // 一次性升級套用提亮版莫蘭迪質感配色
        if (!settingsObj.colorThemeV11) {
          const defaultColorMap = new Map(DEFAULT_SHIFTS.map((s) => [s.id, s.color]));
          const defaultNameColorMap = new Map(DEFAULT_SHIFTS.map((s) => [s.name, s.color]));
          shifts.forEach((s) => {
            if (defaultColorMap.has(s.id)) {
              s.color = defaultColorMap.get(s.id);
            } else if (defaultNameColorMap.has(s.name)) {
              s.color = defaultNameColorMap.get(s.name);
            }
          });
          settingsObj.colorThemeV11 = true;
        }

        // 一次性升級套用高對比配色 V12（含淺底班別的深色文字）
        if (!settingsObj.colorThemeV12) {
          const defaultThemeMap = new Map(DEFAULT_SHIFTS.map((s) => [s.id, s]));
          const defaultNameThemeMap = new Map(DEFAULT_SHIFTS.map((s) => [s.name, s]));
          shifts.forEach((s) => {
            const def = defaultThemeMap.get(s.id) || defaultNameThemeMap.get(s.name);
            if (def) {
              s.color = def.color;
              if (def.textColor) {
                s.textColor = def.textColor;
              } else {
                delete s.textColor;
              }
            }
          });
          settingsObj.colorThemeV12 = true;
        }

        return {
          shifts,
          entries,
          settings: settingsObj,
          dirtyMonths: parsed.dirtyMonths && typeof parsed.dirtyMonths === 'object' ? parsed.dirtyMonths : {}
        };
      }
    } catch (e) {
      console.error('讀取本機資料失敗', e);
    }
    return {
      shifts: structuredClone(DEFAULT_SHIFTS),
      entries: {},
      settings: { ...DEFAULT_SETTINGS },
      dirtyMonths: {}
    };
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function monthKey(y, m) {
    return `${y}-${String(m + 1).padStart(2, '0')}`;
  }

  function markMonthDirty(y, m) {
    state.dirtyMonths[monthKey(y, m)] = true;
    saveState();
    updateDirtyBadge();
  }

  function clearMonthDirty(y, m) {
    delete state.dirtyMonths[monthKey(y, m)];
    saveState();
    updateDirtyBadge();
  }

  function getShiftById(id) {
    return state.shifts.find((s) => s.id === id) || null;
  }

  function showToast(msg, duration = 2600) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), duration);
  }

  function daysBetween(ymdA, ymdB) {
    const [ya, ma, da] = ymdA.split('-').map(Number);
    const [yb, mb, db] = ymdB.split('-').map(Number);
    const utcA = Date.UTC(ya, ma - 1, da);
    const utcB = Date.UTC(yb, mb - 1, db);
    return Math.round((utcB - utcA) / 86400000);
  }

  function addDays(ymd, offset) {
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + offset));
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
  }

  /* ================= 月曆渲染 ================= */
  function renderAll() {
    renderHeader();
    renderCalendar();
    renderBrushPalette();
    renderStats();
    updateDirtyBadge();
  }

  function renderHeader() {
    document.getElementById('monthTitle').textContent = `${viewYear}年${viewMonth + 1}月`;
  }

  function updateDirtyBadge() {
    const isDirty = !!state.dirtyMonths[monthKey(viewYear, viewMonth)];
    document.getElementById('dirtyBadge').classList.toggle('hidden', !isDirty);
  }

  function renderCalendar() {
    const grid = document.getElementById('calendarGrid');
    grid.innerHTML = '';

    const firstDay = new Date(viewYear, viewMonth, 1).getDay(); // 0=Sun
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const todayStr = formatYMD(new Date());

    for (let i = 0; i < firstDay; i++) {
      const empty = document.createElement('div');
      empty.className = 'day-cell empty';
      grid.appendChild(empty);
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const dow = (firstDay + day - 1) % 7;
      const entry = state.entries[dateStr];
      const shift = entry ? getShiftById(entry.shiftId) : null;

      const cell = document.createElement('div');
      cell.className = 'day-cell';
      cell.dataset.date = dateStr;
      if (dateStr === todayStr) cell.classList.add('today');
      if (dow === 0) cell.classList.add('weekend');
      if (dow === 6) cell.classList.add('sat-day');

      const top = document.createElement('div');
      top.className = 'day-top';

      const num = document.createElement('span');
      num.className = 'day-num';
      num.textContent = day;
      top.appendChild(num);

      const indicators = document.createElement('span');
      indicators.className = 'day-indicators';
      if (entry && entry.isRecall) {
        const rTag = document.createElement('span');
        rTag.className = 'recall-tag';
        rTag.textContent = '停';
        indicators.appendChild(rTag);
      }
      if (entry && entry.note && entry.note.trim()) {
        const noteSpan = document.createElement('span');
        noteSpan.textContent = '📝';
        indicators.appendChild(noteSpan);
      }
      top.appendChild(indicators);
      cell.appendChild(top);

      if (shift) {
        const pill = document.createElement('div');
        pill.className = 'shift-pill';
        pill.style.backgroundColor = shift.color;
        pill.style.color = shiftTextColor(shift);
        pill.textContent = shift.short || shift.name;
        cell.appendChild(pill);
      }

      if (entry && entry.customOtEnabled && entry.customOtHours !== '' && entry.customOtHours != null) {
        const otBadge = document.createElement('span');
        otBadge.className = 'custom-ot-badge';
        otBadge.textContent = `實報+${entry.customOtHours}h`;
        cell.appendChild(otBadge);
      }

      grid.appendChild(cell);
    }
  }

  /* ================= 畫筆工具列 ================= */
  function renderBrushPalette() {
    const container = document.getElementById('brushPalette');
    container.innerHTML = '';

    const workShifts = state.shifts.filter((s) => s.category !== 'off');
    const offShifts = state.shifts.filter((s) => s.category === 'off');
    const orderedShifts = [...workShifts, ...offShifts];

    // 上區：全部班別固定 5 欄等寬（每顆方塊完全一樣大）
    const shiftsGrid = document.createElement('div');
    shiftsGrid.className = 'brush-shifts-grid';
    orderedShifts.forEach((shift) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'brush-chip' + (activeBrush === shift.id ? ' active' : '');
      btn.style.backgroundColor = shift.color;
      btn.style.color = shiftTextColor(shift);
      btn.innerHTML = `<span>${escapeHtml(shift.name)}</span>`;
      btn.addEventListener('click', () => {
        activeBrush = activeBrush === shift.id ? null : shift.id;
        updateBrushHint();
        renderBrushPalette();
      });
      shiftsGrid.appendChild(btn);
    });
    container.appendChild(shiftsGrid);

    // 下區：固定底排工具列（與班別區以細線分隔）
    const toolsGrid = document.createElement('div');
    toolsGrid.className = 'brush-tools-grid';

    const recallBtn = document.createElement('button');
    recallBtn.type = 'button';
    recallBtn.className = 'brush-chip recall-chip' + (activeBrush === '__RECALL__' ? ' active' : '');
    recallBtn.textContent = '停休';
    recallBtn.addEventListener('click', () => {
      activeBrush = activeBrush === '__RECALL__' ? null : '__RECALL__';
      updateBrushHint();
      renderBrushPalette();
    });
    toolsGrid.appendChild(recallBtn);

    const detailBtn = document.createElement('button');
    detailBtn.type = 'button';
    detailBtn.className = 'brush-chip tool-chip' + (activeBrush === '__DETAIL__' ? ' active' : '');
    detailBtn.textContent = '備註';
    detailBtn.addEventListener('click', () => {
      activeBrush = activeBrush === '__DETAIL__' ? null : '__DETAIL__';
      updateBrushHint();
      renderBrushPalette();
    });
    toolsGrid.appendChild(detailBtn);

    const eraseBtn = document.createElement('button');
    eraseBtn.type = 'button';
    eraseBtn.className = 'brush-chip tool-chip' + (activeBrush === '__ERASE__' ? ' active' : '');
    eraseBtn.textContent = '清除';
    eraseBtn.addEventListener('click', () => {
      activeBrush = activeBrush === '__ERASE__' ? null : '__ERASE__';
      updateBrushHint();
      renderBrushPalette();
    });
    toolsGrid.appendChild(eraseBtn);

    const manageBtn = document.createElement('button');
    manageBtn.type = 'button';
    manageBtn.className = 'brush-chip tool-chip';
    manageBtn.textContent = '管理';
    manageBtn.addEventListener('click', openShiftManager);
    toolsGrid.appendChild(manageBtn);

    container.appendChild(toolsGrid);

    updateBrushHint();
  }

  function updateBrushHint() {
    const hint = document.getElementById('brushHint');
    const grid = document.getElementById('calendarGrid');
    const isPaintTool = activeBrush !== null && activeBrush !== '__DETAIL__';
    grid.classList.toggle('painting-mode', isPaintTool);

    if (activeBrush === null) {
      hint.textContent = '檢視模式：點下方班別開啟畫筆，或點「備註」編輯單日詳情';
    } else if (activeBrush === '__RECALL__') {
      hint.textContent = '停休模式：點日期標記或取消「停休」（再點一次退出）';
    } else if (activeBrush === '__DETAIL__') {
      hint.textContent = '備註模式：點日期編輯備註、自訂時間或專案實報';
    } else if (activeBrush === '__ERASE__') {
      hint.textContent = '清除模式：點選或滑過日期清除班別（再點一次退出）';
    } else {
      const s = getShiftById(activeBrush);
      hint.textContent = s
        ? `畫筆「${s.name}」：點選或滑過多天塗色（再點一次退出）`
        : '檢視模式：點下方班別開啟畫筆';
    }
  }

  /* ================= 畫筆滑動塗抹 ================= */
  function applyBrushToDate(dateStr) {
    if (!dateStr) return;
    if (activeBrush === '__DETAIL__') {
      openDayModal(dateStr);
      return;
    }

    if (activeBrush === '__RECALL__') {
      const existing = state.entries[dateStr] || {};
      const curShift = existing.shiftId ? getShiftById(existing.shiftId) : null;
      const nextRecall = !existing.isRecall;
      // 若原本是休假或空白日，蓋上停休時自動改為預設上班班別（08-20），之後也可自由改塗 8-16 / 半天4h
      const nextShiftId = nextRecall && (!curShift || curShift.category === 'off')
        ? (state.settings.defaultWorkShiftId || 'work_0820')
        : existing.shiftId;
      state.entries[dateStr] = {
        ...existing,
        shiftId: nextShiftId,
        isRecall: nextRecall
      };
      markMonthDirty(viewYear, viewMonth);
      renderCalendar();
      renderStats();
      return;
    }

    if (activeBrush === '__ERASE__') {
      if (state.entries[dateStr]) {
        delete state.entries[dateStr];
        markMonthDirty(viewYear, viewMonth);
        renderCalendar();
        renderStats();
      }
      return;
    }

    const existing = state.entries[dateStr] || {};
    if (existing.shiftId === activeBrush) return;

    const targetShift = getShiftById(activeBrush);
    state.entries[dateStr] = {
      ...existing,
      shiftId: activeBrush,
      // 改成休假類時自動取消停休標記；改成其他上班時段（如 8-16、半天4h）則保留原本停休標記
      isRecall: targetShift && targetShift.category === 'off' ? false : !!existing.isRecall
    };
    markMonthDirty(viewYear, viewMonth);
    renderCalendar();
    renderStats();
  }

  function setupCalendarPointerPainting() {
    const grid = document.getElementById('calendarGrid');

    grid.addEventListener('pointerdown', (e) => {
      const cell = e.target.closest('.day-cell[data-date]');
      if (!cell) return;
      // 檢視模式（未選工具）與備註模式皆不在 pointerdown 觸發，徹底避免手機滑動誤觸
      if (activeBrush === null || activeBrush === '__DETAIL__') {
        return;
      }
      const dateStr = cell.dataset.date;
      isPainting = true;
      lastPaintedKey = dateStr;
      applyBrushToDate(dateStr);
    });

    // 備註模式改用 click（滑動頁面不會觸發，只有確實點擊日期才開啟單日詳情）
    grid.addEventListener('click', (e) => {
      if (activeBrush !== '__DETAIL__') return;
      const cell = e.target.closest('.day-cell[data-date]');
      if (!cell) return;
      openDayModal(cell.dataset.date);
    });

    grid.addEventListener('pointermove', (e) => {
      if (!isPainting) return;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const cell = el ? el.closest('.day-cell[data-date]') : null;
      if (!cell) return;
      const dateStr = cell.dataset.date;
      if (dateStr !== lastPaintedKey) {
        lastPaintedKey = dateStr;
        applyBrushToDate(dateStr);
      }
    });

    const stopPainting = () => {
      isPainting = false;
      lastPaintedKey = null;
    };
    window.addEventListener('pointerup', stopPainting);
    window.addEventListener('pointercancel', stopPainting);
  }

  function getRateRules() {
    if (Array.isArray(state.settings.rateRules) && state.settings.rateRules.length) {
      return [...state.settings.rateRules].sort((a, b) => a.effectiveMonth.localeCompare(b.effectiveMonth));
    }
    return [{ effectiveMonth: '2020-01', rate: Number(state.settings.otRate) || 245 }];
  }

  function getOtRateForMonth(year, month) {
    const target = monthKey(year, month); // YYYY-MM
    const rules = getRateRules();
    let matched = rules[0].rate;
    for (const r of rules) {
      if (r.effectiveMonth <= target) {
        matched = Number(r.rate);
      } else {
        break;
      }
    }
    return matched;
  }

  function openRateModal() {
    const currentMonth = monthKey(viewYear, viewMonth);
    document.getElementById('rateNewValue').value = getOtRateForMonth(viewYear, viewMonth);
    document.getElementById('rateEffectiveMonth').value = currentMonth;
    document.getElementById('btnRateFromCurrent').textContent = `從本月（${currentMonth}）起`;
    document.getElementById('btnRateFromJan').textContent = `回溯 ${viewYear}-01 起（追補）`;
    renderRateHistoryList();
    openModal('rateModal');
  }

  function renderRateHistoryList() {
    const container = document.getElementById('rateHistoryList');
    container.innerHTML = '';
    const rules = getRateRules();

    rules.forEach((r) => {
      const row = document.createElement('div');
      row.className = 'shift-item';
      row.innerHTML = `
        <div class="shift-item-text">
          <strong>${escapeHtml(r.effectiveMonth)} 起：$${Number(r.rate).toLocaleString('zh-TW')}／小時</strong>
        </div>
        <div class="shift-item-actions">
          ${rules.length > 1 ? `<button class="btn btn-sm btn-danger-outline" data-del-rate="${escapeHtml(r.effectiveMonth)}">刪除</button>` : '<span class="help-text">基準</span>'}
        </div>
      `;
      const delBtn = row.querySelector('[data-del-rate]');
      if (delBtn) {
        delBtn.addEventListener('click', () => {
          state.settings.rateRules = getRateRules().filter((x) => x.effectiveMonth !== r.effectiveMonth);
          const latest = getRateRules().at(-1);
          if (latest) state.settings.otRate = latest.rate;
          saveState();
          renderRateHistoryList();
          renderStats();
          showToast(`已刪除 ${r.effectiveMonth} 時薪紀錄`);
        });
      }
      container.appendChild(row);
    });
  }

  function saveRateRule() {
    const val = Number(document.getElementById('rateNewValue').value);
    const eff = document.getElementById('rateEffectiveMonth').value;
    if (!Number.isFinite(val) || val < 0) {
      showToast('請輸入正確的時薪金額');
      return;
    }
    if (!eff || !/^\d{4}-\d{2}$/.test(eff)) {
      showToast('請選擇生效月份');
      return;
    }

    const rules = getRateRules().filter((r) => r.effectiveMonth !== eff);
    rules.push({ effectiveMonth: eff, rate: val });
    rules.sort((a, b) => a.effectiveMonth.localeCompare(b.effectiveMonth));
    state.settings.rateRules = rules;
    state.settings.otRate = rules[rules.length - 1].rate;

    saveState();
    renderRateHistoryList();
    renderStats();
    showToast(`✅ 已設定 ${eff} 起超勤時薪為 $${val}/時`);
  }

  /* ================= 本月超勤與統計 ================= */
  function renderStats() {
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const { otMaxHours, otMaxPay, dailyOtCap } = state.settings;
    const otRate = getOtRateForMonth(viewYear, viewMonth);

    let totalOtHours = 0;
    let customOtHoursSum = 0;
    let recallDays = 0;
    const shiftCounts = {};

    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const entry = state.entries[dateStr];
      if (!entry || !entry.shiftId) continue;

      const shift = getShiftById(entry.shiftId);
      if (!shift) continue;

      shiftCounts[shift.id] = (shiftCounts[shift.id] || 0) + 1;
      if (entry.isRecall) recallDays++;

      if (entry.customOtEnabled && entry.customOtHours !== '' && entry.customOtHours != null) {
        const hrs = Math.max(0, Number(entry.customOtHours) || 0);
        totalOtHours += hrs;
        customOtHoursSum += hrs;
      } else if (shift.category === 'work') {
        const hrs = Math.min(Math.max(0, Number(shift.otHours) || 0), dailyOtCap);
        totalOtHours += hrs;
      }
    }

    const payableHours = Math.min(totalOtHours, otMaxHours);
    const rawPay = Math.round(payableHours * otRate);
    const finalPay = Math.min(rawPay, otMaxPay);

    const payCapHours = otRate > 0 ? otMaxPay / otRate : otMaxHours;
    const effectiveCapHours = Math.min(otMaxHours, payCapHours);
    const overflowHours = Math.max(0, totalOtHours - effectiveCapHours);
    const isCapped = rawPay >= otMaxPay || totalOtHours >= otMaxHours;

    const capHoursText = formatNum(effectiveCapHours);
    document.getElementById('statOtHours').textContent = formatNum(totalOtHours);
    document.getElementById('statOtMax').textContent = `/ ${otMaxHours} 小時`;
    document.getElementById('statOtPay').textContent = `$${finalPay.toLocaleString('zh-TW')}`;
    document.getElementById('statPayNote').textContent = `$${otRate}/時｜${capHoursText}h封頂`;

    const pct = effectiveCapHours > 0 ? Math.min(100, (totalOtHours / effectiveCapHours) * 100) : 0;
    const bar = document.getElementById('otProgressBar');
    bar.style.width = `${pct}%`;
    bar.classList.toggle('capped', isCapped);

    const capTag = document.getElementById('otCapTag');
    capTag.textContent = '已封頂';
    capTag.classList.toggle('hidden', !isCapped);

    const extraEl = document.getElementById('statOtExtra');
    if (overflowHours > 0.05) {
      extraEl.textContent = customOtHoursSum > 0
        ? `超額 ${formatNum(overflowHours)}h｜含實報 ${formatNum(customOtHoursSum)}h`
        : `超額 ${formatNum(overflowHours)} 小時`;
    } else {
      const remainHours = Math.max(0, effectiveCapHours - totalOtHours);
      extraEl.textContent = customOtHoursSum > 0
        ? `距封頂剩 ${formatNum(remainHours)}h｜實報 ${formatNum(customOtHoursSum)}h`
        : `距封頂剩 ${formatNum(remainHours)} 小時`;
    }

    // 各班別天數膠囊
    const chipsContainer = document.getElementById('shiftSummaryChips');
    chipsContainer.innerHTML = '';
    let hasAny = false;
    state.shifts.forEach((shift) => {
      const count = shiftCounts[shift.id] || 0;
      if (count > 0) {
        hasAny = true;
        const chip = document.createElement('span');
        chip.className = 'summary-chip';
        chip.innerHTML = `<span class="dot" style="background:${shift.color}"></span><span>${escapeHtml(shift.name)}：<strong>${count}天</strong></span>`;
        chipsContainer.appendChild(chip);
      }
    });
    if (recallDays > 0) {
      hasAny = true;
      const rChip = document.createElement('span');
      rChip.className = 'summary-chip';
      rChip.innerHTML = `<span class="dot" style="background:#DC2626"></span><span>停休：<strong>${recallDays}天</strong></span>`;
      chipsContainer.appendChild(rChip);
    }
    if (!hasAny) {
      chipsContainer.innerHTML = `<span class="help-text">本月尚未排班，可按上方「一鍵排班」或直接用畫筆點選日期。</span>`;
    }
  }

  function formatNum(n) {
    return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, '');
  }

  /* ================= 快速套用（4休2 / 填 08-20） ================= */
  function applyCyclePattern() {
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const { workDays, offDays, anchorDate, defaultWorkShiftId, defaultOffShiftId } = state.settings;
    const cycle = Math.max(1, (Number(workDays) || 4) + (Number(offDays) || 2));

    let hasExisting = false;
    for (let d = 1; d <= daysInMonth; d++) {
      const key = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (state.entries[key] && state.entries[key].shiftId) {
        hasExisting = true;
        break;
      }
    }

    if (hasExisting) {
      const ok = confirm(`本月已有排班資料，要依「做 ${workDays} 休 ${offDays}」重新覆蓋整月班別嗎？（單日備註會保留）`);
      if (!ok) return;
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const key = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const diff = daysBetween(anchorDate, key);
      const pos = ((diff % cycle) + cycle) % cycle;
      const shiftId = pos < workDays ? defaultWorkShiftId : defaultOffShiftId;
      state.entries[key] = {
        ...(state.entries[key] || {}),
        shiftId
      };
    }

    markMonthDirty(viewYear, viewMonth);
    renderCalendar();
    renderStats();
    showToast(`已套用 ${viewMonth + 1} 月「做 ${workDays} 休 ${offDays}」預設班表！`);
  }

  /* ================= 單日詳情 / 備註 / 專案實報 ================= */
  function openDayModal(dateStr) {
    activeDetailDateKey = dateStr;
    const entry = state.entries[dateStr] || {};
    document.getElementById('dayModalTitle').textContent = `${dateStr} 單日詳情`;

    const sel = document.getElementById('dayShiftSelect');
    sel.innerHTML = `<option value="">（無班別）</option>`;
    state.shifts.forEach((s) => {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = `${s.name}${s.category === 'work' ? ` (${s.start}-${s.end})` : ' (全天)'}`;
      sel.appendChild(opt);
    });
    sel.value = entry.shiftId || '';

    document.getElementById('dayRecallCheck').checked = !!entry.isRecall;
    const chk = document.getElementById('dayCustomOtCheck');
    chk.checked = !!entry.customOtEnabled;
    document.getElementById('dayCustomOtBox').classList.toggle('hidden', !chk.checked);
    document.getElementById('dayCustomOtHours').value = entry.customOtHours ?? '';
    document.getElementById('dayCustomTime').value = entry.customTime || '';
    document.getElementById('dayNoteInput').value = entry.note || '';

    openModal('dayModal');
  }

  function saveDayDetail() {
    if (!activeDetailDateKey) return;
    const shiftId = document.getElementById('dayShiftSelect').value;
    const isRecall = document.getElementById('dayRecallCheck').checked;
    const customOtEnabled = document.getElementById('dayCustomOtCheck').checked;
    const customOtHours = document.getElementById('dayCustomOtHours').value.trim();
    const customTime = document.getElementById('dayCustomTime').value.trim();
    const note = document.getElementById('dayNoteInput').value.trim();

    if (!shiftId && !note && !customOtEnabled && !isRecall) {
      delete state.entries[activeDetailDateKey];
    } else {
      state.entries[activeDetailDateKey] = {
        shiftId,
        isRecall,
        customOtEnabled,
        customOtHours: customOtEnabled && customOtHours !== '' ? Number(customOtHours) : '',
        customTime,
        note
      };
    }

    markMonthDirty(viewYear, viewMonth);
    renderCalendar();
    renderStats();
    closeModal('dayModal');
    showToast('已更新單日詳情');
  }

  function clearActiveDay() {
    if (!activeDetailDateKey) return;
    delete state.entries[activeDetailDateKey];
    markMonthDirty(viewYear, viewMonth);
    renderCalendar();
    renderStats();
    closeModal('dayModal');
    showToast('已清除該日資料');
  }

  /* ================= 班別管理（自由新增／編輯／刪除） ================= */
  function populate24hTimeSelects() {
    const startSel = document.getElementById('shiftStart');
    const endSel = document.getElementById('shiftEnd');
    if (startSel.options.length > 0) return;

    for (let h = 0; h < 24; h++) {
      for (const m of ['00', '30']) {
        const val = `${String(h).padStart(2, '0')}:${m}`;
        startSel.appendChild(new Option(val, val));
        endSel.appendChild(new Option(val, val));
      }
    }
  }

  function ensureTimeOption(sel, val) {
    if (!val) return;
    const exists = Array.from(sel.options).some((o) => o.value === val);
    if (!exists) {
      sel.appendChild(new Option(val, val));
    }
    sel.value = val;
  }

  function restoreDefaultColors() {
    if (!confirm('要將內建 10 個班別的名稱、時間、超勤與顏色全部還原成預設值嗎？（已排好的班表與你另外新增的自訂班別會保留）')) return;
    const defaultIds = new Set(DEFAULT_SHIFTS.map((s) => s.id));
    const defaultNames = new Set(DEFAULT_SHIFTS.map((s) => s.name));
    const customShifts = state.shifts.filter((s) => !defaultIds.has(s.id) && !defaultNames.has(s.name));
    state.shifts = [...structuredClone(DEFAULT_SHIFTS), ...customShifts];
    saveState();
    resetShiftForm();
    renderShiftList();
    renderAll();
    showToast('已還原全部預設班別與顏色！');
  }

  function openShiftManager() {
    populate24hTimeSelects();
    resetShiftForm();
    renderShiftList();
    openModal('shiftModal');
  }

  function renderShiftList() {
    const container = document.getElementById('shiftListContainer');
    container.innerHTML = '';

    state.shifts.forEach((s) => {
      const item = document.createElement('div');
      item.className = 'shift-item';
      const subText = s.category === 'off'
        ? '全天休假'
        : `${s.start}–${s.end}｜超勤${s.otHours}h`;

      item.innerHTML = `
        <div class="shift-item-info">
          <div class="shift-swatch" style="background:${s.color}"></div>
          <div class="shift-item-text">
            <strong>${escapeHtml(s.name)} <small style="color:#64748B">(${escapeHtml(s.short)})</small></strong>
            <span>${escapeHtml(subText)}</span>
          </div>
        </div>
        <div class="shift-item-actions">
          <button class="btn btn-sm btn-secondary" data-edit="${s.id}">編輯</button>
          <button class="btn btn-sm btn-danger-outline" data-del="${s.id}">刪除</button>
        </div>
      `;

      item.querySelector('[data-edit]').addEventListener('click', () => fillShiftForm(s));
      item.querySelector('[data-del]').addEventListener('click', () => deleteShift(s.id));
      container.appendChild(item);
    });
  }

  function fillShiftForm(s) {
    document.getElementById('shiftFormHeading').textContent = `編輯班別：${s.name}`;
    document.getElementById('editShiftId').value = s.id;
    document.getElementById('shiftName').value = s.name;
    document.getElementById('shiftShort').value = s.short;
    document.getElementById('shiftCategory').value = s.category;
    document.getElementById('shiftColor').value = s.color;
    ensureTimeOption(document.getElementById('shiftStart'), s.start || '08:00');
    ensureTimeOption(document.getElementById('shiftEnd'), s.end || '20:00');
    document.getElementById('shiftOvernight').checked = !!s.overnight;
    document.getElementById('shiftOtHours').value = s.otHours ?? 0;
    document.getElementById('workTimeFields').classList.toggle('hidden', s.category === 'off');
    document.getElementById('btnResetShiftForm').classList.remove('hidden');

    // 自動平滑捲動到下方編輯表單處
    const heading = document.getElementById('shiftFormHeading');
    if (heading) {
      heading.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function resetShiftForm() {
    document.getElementById('shiftFormHeading').textContent = '新增班別';
    document.getElementById('editShiftId').value = '';
    document.getElementById('shiftName').value = '';
    document.getElementById('shiftShort').value = '';
    document.getElementById('shiftCategory').value = 'work';
    document.getElementById('shiftColor').value = '#3B82F6';
    document.getElementById('shiftStart').value = '08:00';
    document.getElementById('shiftEnd').value = '20:00';
    document.getElementById('shiftOvernight').checked = false;
    document.getElementById('shiftOtHours').value = '4';
    document.getElementById('workTimeFields').classList.remove('hidden');
    document.getElementById('btnResetShiftForm').classList.add('hidden');
  }

  function saveShiftFromForm() {
    const id = document.getElementById('editShiftId').value;
    const name = document.getElementById('shiftName').value.trim();
    const short = document.getElementById('shiftShort').value.trim() || name.slice(0, 6);
    const category = document.getElementById('shiftCategory').value;
    const color = document.getElementById('shiftColor').value;
    const start = category === 'work' ? document.getElementById('shiftStart').value : '';
    const end = category === 'work' ? document.getElementById('shiftEnd').value : '';
    const overnight = category === 'work' ? document.getElementById('shiftOvernight').checked : false;
    const otHours = category === 'work' ? Math.max(0, Number(document.getElementById('shiftOtHours').value) || 0) : 0;

    if (!name) {
      showToast('請輸入班別名稱');
      return;
    }

    if (id) {
      const idx = state.shifts.findIndex((s) => s.id === id);
      if (idx >= 0) {
        const prev = state.shifts[idx];
        const nextObj = { id, name, short, category, start, end, overnight, otHours, color };
        // 若未更改顏色且原本有指定深色字，完整保留；若換了新色則交由 shiftTextColor 依亮度自動判斷
        if (prev && prev.textColor && String(prev.color).toLowerCase() === String(color).toLowerCase()) {
          nextObj.textColor = prev.textColor;
        }
        state.shifts[idx] = nextObj;
      }
    } else {
      const newId = 'shift_' + Date.now();
      state.shifts.push({ id: newId, name, short, category, start, end, overnight, otHours, color });
      activeBrush = newId;
    }

    saveState();
    resetShiftForm();
    renderShiftList();
    renderAll();
    showToast('已儲存班別');
  }

  function deleteShift(id) {
    if (state.shifts.length <= 1) {
      showToast('至少需保留一個班別');
      return;
    }
    if (!confirm('確定要刪除這個班別嗎？')) return;
    state.shifts = state.shifts.filter((s) => s.id !== id);
    if (activeBrush === id) activeBrush = null;
    saveState();
    renderShiftList();
    renderAll();
    showToast('已刪除班別');
  }

  /* ================= 系統設定 ================= */
  function openSettingsModal() {
    const s = state.settings;
    document.getElementById('cfgWorkDays').value = s.workDays;
    document.getElementById('cfgOffDays').value = s.offDays;
    document.getElementById('cfgAnchorDate').value = s.anchorDate;
    document.getElementById('cfgOtRate').value = getOtRateForMonth(viewYear, viewMonth);
    document.getElementById('cfgOtMaxHours').value = s.otMaxHours;
    document.getElementById('cfgOtMaxPay').value = s.otMaxPay;
    document.getElementById('cfgDailyOtCap').value = s.dailyOtCap;
    document.getElementById('cfgGasUrl').value = s.gasUrl || '';
    document.getElementById('cfgCalendarName').value = s.calendarName || '班表';
    document.getElementById('cfgSyncToken').value = s.syncToken || '';
    document.getElementById('cfgShareEmail').value = s.shareEmail || '';

    const workSel = document.getElementById('cfgDefaultWorkShift');
    workSel.innerHTML = '';
    state.shifts.forEach((sh) => {
      workSel.appendChild(new Option(sh.name, sh.id));
    });
    workSel.value = s.defaultWorkShiftId;

    openModal('settingsModal');
  }

  function saveSettings() {
    const newRate = Math.max(0, Number(document.getElementById('cfgOtRate').value) || 245);
    const currentMonth = monthKey(viewYear, viewMonth);
    let rules = getRateRules();
    if (getOtRateForMonth(viewYear, viewMonth) !== newRate) {
      rules = rules.filter((r) => r.effectiveMonth !== currentMonth);
      rules.push({ effectiveMonth: currentMonth, rate: newRate });
      rules.sort((a, b) => a.effectiveMonth.localeCompare(b.effectiveMonth));
    }
    state.settings = {
      workDays: Math.max(1, Number(document.getElementById('cfgWorkDays').value) || 4),
      offDays: Math.max(1, Number(document.getElementById('cfgOffDays').value) || 2),
      anchorDate: document.getElementById('cfgAnchorDate').value || DEFAULT_SETTINGS.anchorDate,
      defaultWorkShiftId: document.getElementById('cfgDefaultWorkShift').value,
      defaultOffShiftId: 'off_rotate',
      otRate: newRate,
      rateRules: rules,
      otMaxHours: Math.max(0, Number(document.getElementById('cfgOtMaxHours').value) || 80),
      otMaxPay: Math.max(0, Number(document.getElementById('cfgOtMaxPay').value) || 19000),
      dailyOtCap: Math.max(0, Number(document.getElementById('cfgDailyOtCap').value) || 4),
      gasUrl: document.getElementById('cfgGasUrl').value.trim(),
      calendarName: document.getElementById('cfgCalendarName').value.trim() || '班表',
      syncToken: document.getElementById('cfgSyncToken').value.trim(),
      shareEmail: document.getElementById('cfgShareEmail').value.trim()
    };
    saveState();
    renderAll();
    closeModal('settingsModal');
    showToast('已儲存設定');
  }

  /* ================= 產生本月同步事件清單 ================= */
  function buildMonthEvents(year, month) {
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const events = [];

    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const entry = state.entries[dateStr];
      if (!entry || !entry.shiftId) continue;

      const shift = getShiftById(entry.shiftId);
      if (!shift) continue;

      // 寫入日曆維持跟班表一致，不額外添加系統註記；僅在使用者有填備註時寫入說明欄
      const description = entry.note ? entry.note.trim() : '';
      const eventTitle = entry.isRecall ? `停休 ${shift.name}` : shift.name;

      if (shift.category === 'off') {
        events.push({
          date: dateStr,
          title: eventTitle,
          allDay: true,
          description
        });
      } else {
        let startTime = shift.start || '08:00';
        let endTime = shift.end || '20:00';
        let overnight = !!shift.overnight;

        // 若單日有自訂時間（例如停半天 14:00-18:00 或專案 08:00-22:00）
        if (entry.customTime && /^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/.test(entry.customTime)) {
          const [sT, eT] = entry.customTime.split('-').map((t) => t.trim().padStart(5, '0'));
          startTime = sT;
          endTime = eT;
          overnight = eT <= sT;
        }

        const endDate = overnight ? addDays(dateStr, 1) : dateStr;
        events.push({
          date: dateStr,
          title: eventTitle,
          allDay: false,
          startISO: `${dateStr}T${startTime}:00+08:00`,
          endISO: `${endDate}T${endTime}:00+08:00`,
          description
        });
      }
    }
    return events;
  }

  /* ================= Google Apps Script 同步 ================= */
  async function syncCurrentMonthToGoogle() {
    const gasUrl = state.settings.gasUrl;
    if (!gasUrl) {
      showToast('尚未設定 Google Apps Script 網址，先開啟設定頁');
      openSettingsModal();
      return;
    }

    const btn = document.getElementById('btnSyncCalendar');
    const txt = document.getElementById('syncBtnText');
    btn.disabled = true;
    txt.textContent = '⏳ 同步中...';

    try {
      const mKey = monthKey(viewYear, viewMonth);
      const events = buildMonthEvents(viewYear, viewMonth);
      const payload = {
        action: 'syncMonth',
        token: state.settings.syncToken || '',
        calendarName: state.settings.calendarName || '班表',
        year: viewYear,
        month: viewMonth + 1,
        events,
        backup: {
          shifts: state.shifts,
          entries: state.entries,
          settings: { ...state.settings, gasUrl: '', syncToken: '' }
        }
      };

      const res = await fetch(gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (!data.ok) throw new Error(data.error || '同步失敗');

      clearMonthDirty(viewYear, viewMonth);
      const skippedText = data.unchanged > 0 ? `，略過 ${data.unchanged} 筆未變動` : '';
      const secText = data.elapsedMs ? `（${(data.elapsedMs / 1000).toFixed(1)}秒）` : '';
      showToast(`已同步 ${mKey}：更新 ${data.created} 筆${skippedText}${secText}`, 3800);
    } catch (err) {
      console.error(err);
      showToast(`❌ 同步失敗：${err.message}`, 4000);
    } finally {
      btn.disabled = false;
      txt.textContent = '同步日曆';
    }
  }

  async function testGasConnection() {
    const url = document.getElementById('cfgGasUrl').value.trim();
    const token = document.getElementById('cfgSyncToken').value.trim();
    if (!url) {
      showToast('請先貼上 Google Apps Script 網址');
      return;
    }
    showToast('連線測試中...');
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'ping', token })
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || '驗證失敗');
      showToast(`✅ 連線成功！（副日曆：${document.getElementById('cfgCalendarName').value || '班表'}）`, 3200);
    } catch (err) {
      showToast(`❌ 無法連線：${err.message}`, 4000);
    }
  }

  async function pullBackupFromCloud() {
    const url = document.getElementById('cfgGasUrl').value.trim() || state.settings.gasUrl;
    const token = document.getElementById('cfgSyncToken').value.trim() || state.settings.syncToken;
    if (!url) {
      showToast('請先填入 Google Apps Script 網址');
      return;
    }
    if (!confirm('確定要從 Google 雲端還原班表與班別設定嗎？這會覆蓋本機目前的資料。')) return;

    showToast('正在從雲端讀取...');
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'getBackup', token })
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || '讀取失敗');
      if (!data.backup) {
        showToast('雲端目前還沒有備份資料');
        return;
      }
      state.shifts = data.backup.shifts || state.shifts;
      state.entries = data.backup.entries || {};
      state.settings = {
        ...state.settings,
        ...(data.backup.settings || {}),
        gasUrl: url,
        syncToken: token
      };
      state.dirtyMonths = {};
      saveState();
      renderAll();
      closeModal('settingsModal');
      showToast('✅ 已從雲端還原班表與設定！');
    } catch (err) {
      showToast(`❌ 還原失敗：${err.message}`, 4000);
    }
  }

  /* ================= 分享副日曆 ================= */
  async function shareCalendarWithFamily() {
    const url = document.getElementById('cfgGasUrl').value.trim() || state.settings.gasUrl;
    const token = document.getElementById('cfgSyncToken').value.trim() || state.settings.syncToken;
    const calendarName = document.getElementById('cfgCalendarName').value.trim() || state.settings.calendarName || '班表';
    const email = document.getElementById('cfgShareEmail').value.trim();

    if (!email || !email.includes('@')) {
      showToast('請輸入正確的 Gmail 信箱');
      return;
    }
    if (!url) {
      showToast('請先設定 Google Apps Script 網址並儲存');
      return;
    }

    showToast(`正在共享「${calendarName}」副日曆給 ${email}...`);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'shareCalendar',
          token,
          calendarName,
          email
        })
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || '共享失敗');

      state.settings.shareEmail = email;
      saveState();
      showToast(`已共享「${calendarName}」給 ${email}，對方信箱會收到邀請通知`, 4200);
    } catch (err) {
      showToast(`共享失敗：${err.message}`, 4500);
    }
  }

  /* ================= 複製本月文字班表（貼 LINE 用） ================= */
  async function copyMonthTextForLine() {
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const weekNames = ['日', '一', '二', '三', '四', '五', '六'];
    const lines = [`📅 ${viewYear}年${viewMonth + 1}月 班表`];

    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const entry = state.entries[dateStr];
      if (!entry || !entry.shiftId) continue;
      const shift = getShiftById(entry.shiftId);
      if (!shift) continue;
      const dow = weekNames[new Date(viewYear, viewMonth, day).getDay()];
      const title = entry.isRecall ? `停休 ${shift.name}` : shift.name;
      const notePart = entry.note ? `（${entry.note}）` : '';
      lines.push(`${viewMonth + 1}/${day}(${dow}) ${title}${notePart}`);
    }

    if (lines.length === 1) {
      showToast('本月尚未排班');
      return;
    }

    const text = lines.join('\n');
    try {
      await navigator.clipboard.writeText(text);
      showToast('✅ 已複製本月班表文字，可直接貼到 LINE！');
    } catch {
      prompt('請長按複製以下班表文字：', text);
    }
  }

  /* ================= 專屬連結（換手機免重填 Apps Script 網址） ================= */
  async function copyBindLink() {
    const gasUrl = document.getElementById('cfgGasUrl').value.trim() || state.settings.gasUrl;
    const calName = document.getElementById('cfgCalendarName').value.trim() || state.settings.calendarName || '班表';
    if (!gasUrl) {
      showToast('請先填入 Apps Script 網址');
      return;
    }

    const base = `${location.origin}${location.pathname}`;
    const hash = `#gas=${encodeURIComponent(gasUrl)}&cal=${encodeURIComponent(calName)}`;
    const fullUrl = base + hash;

    try {
      await navigator.clipboard.writeText(fullUrl);
      showToast('已複製專屬連結！可存到自己 LINE，換機點開即自動綁定', 3800);
    } catch {
      prompt('請複製以下專屬連結（不含密碼，僅本機解析）：', fullUrl);
    }
  }

  async function handleBindLinkOnLoad() {
    if (!location.hash || !location.hash.includes('gas=')) return;
    try {
      const params = new URLSearchParams(location.hash.slice(1));
      const gasUrl = params.get('gas');
      const calName = params.get('cal');
      if (!gasUrl) return;

      state.settings.gasUrl = gasUrl.trim();
      if (calName) state.settings.calendarName = calName.trim();
      saveState();

      // 立刻清除網址列上的 #gas 參數，不留痕跡
      history.replaceState(null, '', location.pathname + location.search);

      showToast('已自動綁定 Apps Script 網址，正在嘗試從雲端同步...', 3000);
      const res = await fetch(state.settings.gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'getBackup', token: state.settings.syncToken || '' })
      });
      const data = await res.json();
      if (data.ok && data.backup) {
        state.shifts = data.backup.shifts || state.shifts;
        state.entries = data.backup.entries || {};
        state.settings = {
          ...state.settings,
          ...(data.backup.settings || {}),
          gasUrl: state.settings.gasUrl,
          calendarName: state.settings.calendarName,
          syncToken: state.settings.syncToken
        };
        state.dirtyMonths = {};
        saveState();
        renderAll();
        showToast('已自動從雲端還原班表與設定！', 3500);
      } else if (!data.ok && String(data.error || '').includes('密碼')) {
        openSettingsModal();
        showToast('已自動填入網址，請輸入安全密碼後按「雲端還原」', 4200);
      }
    } catch (err) {
      console.error('自動綁定連結失敗', err);
    }
  }

  /* ================= 產生整月班表圖片（直式手機質感比例） ================= */
  async function shareMonthAsImage() {
    const firstDay = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const totalCells = firstDay + daysInMonth;
    const rows = Math.ceil(totalCells / 7);

    // 預先統計各班別天數，計算底部膠囊需要幾行
    const counts = {};
    let recallCount = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const ds = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const ent = state.entries[ds];
      if (!ent || !ent.shiftId) continue;
      const sh = getShiftById(ent.shiftId);
      if (!sh) continue;
      counts[sh.id] = (counts[sh.id] || 0) + 1;
      if (ent.isRecall) recallCount++;
    }

    const summaryItems = [];
    state.shifts.forEach((s) => {
      if (counts[s.id]) summaryItems.push({ color: s.color, text: `${s.name}：${counts[s.id]}天` });
    });
    if (recallCount > 0) {
      summaryItems.push({ color: '#DC2626', text: `停休：${recallCount}天` });
    }

    const scale = 2;
    const width = 580; // 手機螢幕最舒適的直式長方形比例（約 580x790，2x 輸出 1160px）
    const pad = 22;
    const cardW = width - pad * 2;
    const headerH = 74;
    const weekH = 38;
    const cellH = 106;
    const gridH = rows * cellH;

    // 先建立暫存 canvas 測量膠囊換行高度
    const measureCtx = document.createElement('canvas').getContext('2d');
    measureCtx.font = '700 13px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    const chipGapX = 8;
    const chipGapY = 8;
    const chipH = 28;
    const innerPadX = 16;
    const maxRowW = cardW - innerPadX * 2;
    const chipRows = [];
    let curRow = [];
    let curW = 0;

    summaryItems.forEach((item) => {
      const chipW = Math.ceil(measureCtx.measureText(item.text).width) + 32;
      if (curRow.length && curW + chipGapX + chipW > maxRowW) {
        chipRows.push(curRow);
        curRow = [{ ...item, w: chipW }];
        curW = chipW;
      } else {
        curRow.push({ ...item, w: chipW });
        curW += (curRow.length > 1 ? chipGapX : 0) + chipW;
      }
    });
    if (curRow.length) chipRows.push(curRow);

    const footerPadY = 16;
    const footerH = chipRows.length
      ? footerPadY * 2 + chipRows.length * chipH + (chipRows.length - 1) * chipGapY
      : 54;

    const cardH = headerH + weekH + gridH + footerH;
    const height = pad * 2 + cardH;

    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);

    // 柔和淺灰藍背景
    ctx.fillStyle = '#EEF2F7';
    ctx.fillRect(0, 0, width, height);

    // 主卡片（含細緻陰影）
    const cardX = pad;
    const cardY = pad;
    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.10)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    drawRoundRect(ctx, cardX, cardY, cardW, cardH, 18, '#FFFFFF');
    ctx.restore();
    drawRoundRect(ctx, cardX, cardY, cardW, cardH, 18, null, '#E2E8F0');

    // 頂部深藍漸層標題列
    ctx.save();
    drawRoundRectPath(ctx, cardX, cardY, cardW, cardH, 18);
    ctx.clip();

    const grad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + headerH);
    grad.addColorStop(0, '#1E3A8A');
    grad.addColorStop(1, '#172554');
    ctx.fillStyle = grad;
    ctx.fillRect(cardX, cardY, cardW, headerH);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 24px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${viewYear}年${viewMonth + 1}月`, cardX + 20, cardY + headerH / 2 + 1);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.font = '600 14px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('班表', cardX + cardW - 20, cardY + headerH / 2 + 1);

    // 星期列
    const weekY = cardY + headerH;
    const colW = cardW / 7;
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(cardX, weekY, cardW, weekH);
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cardX, weekY + weekH);
    ctx.lineTo(cardX + cardW, weekY + weekH);
    ctx.stroke();

    const weekLabels = ['日', '一', '二', '三', '四', '五', '六'];
    ctx.font = '700 14px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    weekLabels.forEach((w, idx) => {
      ctx.fillStyle = idx === 0 ? '#DC2626' : idx === 6 ? '#2563EB' : '#64748B';
      ctx.fillText(w, cardX + colW * idx + colW / 2, weekY + weekH / 2);
    });

    // 月曆格線與日期
    const gridY = weekY + weekH;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < 7; c++) {
        const cellIdx = r * 7 + c;
        const day = cellIdx - firstDay + 1;
        const x = cardX + c * colW;
        const y = gridY + r * cellH;

        if (day < 1 || day > daysInMonth) {
          ctx.fillStyle = '#FAFBFC';
          ctx.fillRect(x, y, colW, cellH);
        }

        ctx.strokeStyle = '#F1F5F9';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, colW, cellH);

        if (day < 1 || day > daysInMonth) continue;

        const dateStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const entry = state.entries[dateStr];
        const shift = entry ? getShiftById(entry.shiftId) : null;

        // 日期數字
        ctx.font = '700 15px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = c === 0 ? '#DC2626' : c === 6 ? '#2563EB' : '#0F172A';
        ctx.fillText(String(day), x + 8, y + 9);

        // 停休角標
        if (entry && entry.isRecall) {
          drawRoundRect(ctx, x + colW - 25, y + 8, 19, 18, 4, '#DC2626');
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '700 11px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('停', x + colW - 15.5, y + 17.5);
        }

        // 班別色塊膠囊
        if (shift) {
          drawRoundRect(ctx, x + 6, y + 40, colW - 12, 38, 9, shift.color);
          ctx.fillStyle = shiftTextColor(shift);
          ctx.font = '700 15px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(shift.short || shift.name, x + colW / 2, y + 59.5);
        }
      }
    }

    // 底部統計膠囊區
    const footY = gridY + gridH;
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(cardX, footY, cardW, footerH);
    ctx.strokeStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.moveTo(cardX, footY);
    ctx.lineTo(cardX + cardW, footY);
    ctx.stroke();

    if (chipRows.length) {
      chipRows.forEach((rowItems, rIdx) => {
        let cx = cardX + innerPadX;
        const cy = footY + footerPadY + rIdx * (chipH + chipGapY);
        rowItems.forEach((item) => {
          drawRoundRect(ctx, cx, cy, item.w, chipH, 14, '#FFFFFF', '#E2E8F0');
          // 小色點
          ctx.beginPath();
          ctx.arc(cx + 12, cy + chipH / 2, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = item.color;
          ctx.fill();
          // 文字
          ctx.fillStyle = '#0F172A';
          ctx.font = '700 13px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(item.text, cx + 22, cy + chipH / 2 + 0.5);
          cx += item.w + chipGapX;
        });
      });
    } else {
      ctx.fillStyle = '#64748B';
      ctx.font = '600 13px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('本月尚未排班', cardX + cardW / 2, footY + footerH / 2);
    }

    ctx.restore();

    const fileName = `班表_${viewYear}-${String(viewMonth + 1).padStart(2, '0')}.png`;
    canvas.toBlob(async (blob) => {
      if (!blob) {
        showToast('產生圖片失敗');
        return;
      }
      const file = new File([blob], fileName, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({
            title: `${viewYear}年${viewMonth + 1}月班表`,
            files: [file]
          });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`已下載班表圖片（${fileName}）`);
    }, 'image/png');
  }

  function drawRoundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawRoundRect(ctx, x, y, w, h, r, fill, stroke) {
    drawRoundRectPath(ctx, x, y, w, h, r);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  /* ================= 匯出本月 .ics 檔案 ================= */
  function exportCurrentMonthIcs() {
    const events = buildMonthEvents(viewYear, viewMonth);
    if (!events.length) {
      showToast('本月沒有可匯出的班表');
      return;
    }

    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//ShiftCalendarApp//ZH-TW',
      'CALSCALE:GREGORIAN',
      'X-WR-TIMEZONE:Asia/Taipei'
    ];

    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

    events.forEach((ev, idx) => {
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:shift-cal-${ev.date}-${idx}@local`);
      lines.push(`DTSTAMP:${stamp}`);
      lines.push(`SUMMARY:${escapeIcs(ev.title)}`);
      if (ev.allDay) {
        const dStart = ev.date.replace(/-/g, '');
        const dEnd = addDays(ev.date, 1).replace(/-/g, '');
        lines.push(`DTSTART;VALUE=DATE:${dStart}`);
        lines.push(`DTEND;VALUE=DATE:${dEnd}`);
      } else {
        const s = ev.startISO.slice(0, 19).replace(/[-:]/g, '');
        const e = ev.endISO.slice(0, 19).replace(/[-:]/g, '');
        lines.push(`DTSTART;TZID=Asia/Taipei:${s}`);
        lines.push(`DTEND;TZID=Asia/Taipei:${e}`);
      }
      if (ev.description) {
        lines.push(`DESCRIPTION:${escapeIcs(ev.description)}`);
      }
      lines.push('END:VEVENT');
    });

    lines.push('END:VCALENDAR');

    const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `班表_${viewYear}-${String(viewMonth + 1).padStart(2, '0')}.ics`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast(`已下載 ${viewMonth + 1} 月 .ics 班表檔`);
  }

  function escapeIcs(str) {
    return String(str).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* ================= Modal 通用控制 ================= */
  function openModal(id) {
    document.getElementById(id).classList.remove('hidden');
  }

  function closeModal(id) {
    document.getElementById(id).classList.add('hidden');
  }

  /* ================= 事件綁定 ================= */
  function bindEvents() {
    document.getElementById('btnPrevMonth').addEventListener('click', () => {
      viewMonth--;
      if (viewMonth < 0) { viewMonth = 11; viewYear--; }
      renderAll();
    });

    document.getElementById('btnNextMonth').addEventListener('click', () => {
      viewMonth++;
      if (viewMonth > 11) { viewMonth = 0; viewYear++; }
      renderAll();
    });

    document.getElementById('btnToday').addEventListener('click', () => {
      const now = new Date();
      viewYear = now.getFullYear();
      viewMonth = now.getMonth();
      renderAll();
    });

    document.getElementById('btnApplyPattern').addEventListener('click', applyCyclePattern);
    document.getElementById('btnShareImage').addEventListener('click', shareMonthAsImage);
    document.getElementById('btnSyncCalendar').addEventListener('click', syncCurrentMonthToGoogle);
    document.getElementById('btnSettings').addEventListener('click', openSettingsModal);
    document.getElementById('btnQuickRate').addEventListener('click', openRateModal);
    document.getElementById('btnRateFromCurrent').addEventListener('click', () => {
      document.getElementById('rateEffectiveMonth').value = monthKey(viewYear, viewMonth);
    });
    document.getElementById('btnRateFromJan').addEventListener('click', () => {
      document.getElementById('rateEffectiveMonth').value = `${viewYear}-01`;
    });
    document.getElementById('btnSaveRateRule').addEventListener('click', saveRateRule);

    // 單日詳情彈窗
    document.getElementById('dayCustomOtCheck').addEventListener('change', (e) => {
      document.getElementById('dayCustomOtBox').classList.toggle('hidden', !e.target.checked);
    });
    document.getElementById('btnSaveDay').addEventListener('click', saveDayDetail);
    document.getElementById('btnClearDay').addEventListener('click', clearActiveDay);

    // 班別管理彈窗
    document.getElementById('shiftCategory').addEventListener('change', (e) => {
      document.getElementById('workTimeFields').classList.toggle('hidden', e.target.value === 'off');
    });
    document.getElementById('btnSaveShift').addEventListener('click', saveShiftFromForm);
    document.getElementById('btnResetShiftForm').addEventListener('click', resetShiftForm);
    document.getElementById('btnResetDefaultColors').addEventListener('click', restoreDefaultColors);

    // 設定彈窗
    document.getElementById('btnSaveSettings').addEventListener('click', saveSettings);
    document.getElementById('btnTestGas').addEventListener('click', testGasConnection);
    document.getElementById('btnPullCloud').addEventListener('click', pullBackupFromCloud);
    document.getElementById('btnExportIcs').addEventListener('click', exportCurrentMonthIcs);
    document.getElementById('btnShareCalendar').addEventListener('click', shareCalendarWithFamily);
    document.getElementById('btnCopyText').addEventListener('click', copyMonthTextForLine);
    document.getElementById('btnCopyBindLink').addEventListener('click', copyBindLink);

    // 關閉 Modal
    document.querySelectorAll('[data-close]').forEach((el) => {
      el.addEventListener('click', () => closeModal(el.dataset.close));
    });

    setupCalendarPointerPainting();
  }

  /* ================= 啟動 ================= */
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  bindEvents();
  renderAll();
  handleBindLinkOnLoad();
})();
