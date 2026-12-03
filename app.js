(() => {
  'use strict';

  const STORAGE_KEY = 'police_shift_app_v1';

  const DEFAULT_SHIFTS = [
    { id: 'work_0820', name: '08-20', short: '08-20', category: 'work', start: '08:00', end: '20:00', overnight: false, otHours: 4, color: '#2563EB' },
    { id: 'work_0818', name: '08-18', short: '08-18', category: 'work', start: '08:00', end: '18:00', overnight: false, otHours: 2, color: '#0284C7' },
    { id: 'work_0816', name: '08-16', short: '08-16', category: 'work', start: '08:00', end: '16:00', overnight: false, otHours: 0, color: '#0D9488' },
    { id: 'work_2008', name: '夜班 20-08', short: '夜20-08', category: 'work', start: '20:00', end: '08:00', overnight: true, otHours: 4, color: '#7C3AED' },
    { id: 'work_recall', name: '停休', short: '停休', category: 'work', start: '08:00', end: '20:00', overnight: false, otHours: 4, color: '#DC2626' },
    { id: 'off_rotate', name: '輪休', short: '輪休', category: 'off', start: '', end: '', overnight: false, otHours: 0, color: '#16A34A' },
    { id: 'off_leave', name: '休假', short: '休假', category: 'off', start: '', end: '', overnight: false, otHours: 0, color: '#059669' },
    { id: 'off_comp', name: '補休', short: '補休', category: 'off', start: '', end: '', overnight: false, otHours: 0, color: '#D97706' }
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
  let activeBrush = 'work_0820'; // shiftId | '__DETAIL__' | '__ERASE__'
  let isPainting = false;
  let lastPaintedKey = null;
  let activeDetailDateKey = null;
  let toastTimer = null;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          shifts: Array.isArray(parsed.shifts) && parsed.shifts.length ? parsed.shifts : structuredClone(DEFAULT_SHIFTS),
          entries: parsed.entries && typeof parsed.entries === 'object' ? parsed.entries : {},
          settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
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
    const workDays = state.settings.workDays || 4;
    const offDays = state.settings.offDays || 2;
    document.querySelector('#btnApplyPattern span').textContent = `⚡ 套用 ${workDays}休${offDays}`;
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
      if (entry && entry.note && entry.note.trim()) {
        indicators.textContent = '📝';
      }
      top.appendChild(indicators);
      cell.appendChild(top);

      if (shift) {
        const pill = document.createElement('div');
        pill.className = 'shift-pill';
        pill.style.backgroundColor = shift.color;
        pill.textContent = shift.short || shift.name;
        cell.appendChild(pill);
      }

      if (entry && entry.customOtEnabled && entry.customOtHours !== '' && entry.customOtHours != null) {
        const otBadge = document.createElement('span');
        otBadge.className = 'custom-ot-badge';
        otBadge.textContent = `實報+${entry.customOtHours}h`;
        cell.appendChild(otBadge);
      }

      // 雙擊直接開單日詳情
      cell.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        openDayModal(dateStr);
      });

      grid.appendChild(cell);
    }
  }

  /* ================= 畫筆工具列 ================= */
  function renderBrushPalette() {
    const container = document.getElementById('brushPalette');
    container.innerHTML = '';

    state.shifts.forEach((shift) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'brush-chip' + (activeBrush === shift.id ? ' active' : '');
      btn.style.backgroundColor = shift.color;
      const otText = shift.category === 'work' && shift.otHours > 0 ? `<small>+${shift.otHours}h</small>` : '';
      btn.innerHTML = `<span>${escapeHtml(shift.name)}</span>${otText}`;
      btn.addEventListener('click', () => {
        activeBrush = shift.id;
        updateBrushHint();
        renderBrushPalette();
      });
      container.appendChild(btn);
    });

    // 詳情 / 備註模式
    const detailBtn = document.createElement('button');
    detailBtn.type = 'button';
    detailBtn.className = 'brush-chip tool-chip' + (activeBrush === '__DETAIL__' ? ' active' : '');
    detailBtn.textContent = '📝 備註／實報';
    detailBtn.addEventListener('click', () => {
      activeBrush = '__DETAIL__';
      updateBrushHint();
      renderBrushPalette();
    });
    container.appendChild(detailBtn);

    // 清除橡皮擦
    const eraseBtn = document.createElement('button');
    eraseBtn.type = 'button';
    eraseBtn.className = 'brush-chip tool-chip' + (activeBrush === '__ERASE__' ? ' active' : '');
    eraseBtn.textContent = '🧹 清除';
    eraseBtn.addEventListener('click', () => {
      activeBrush = '__ERASE__';
      updateBrushHint();
      renderBrushPalette();
    });
    container.appendChild(eraseBtn);

    updateBrushHint();
  }

  function updateBrushHint() {
    const hint = document.getElementById('brushHint');
    if (activeBrush === '__DETAIL__') {
      hint.textContent = '📝 詳情模式：點擊日期可寫備註或設定專案實報超勤';
    } else if (activeBrush === '__ERASE__') {
      hint.textContent = '🧹 清除模式：點擊或滑過日期即可清除班別';
    } else {
      const s = getShiftById(activeBrush);
      hint.textContent = s
        ? `🎨 畫筆「${s.name}」：點擊或滑過多天塗色（雙擊開備註）`
        : '🎨 畫筆模式：點選下方班別開始排班';
    }
  }

  /* ================= 畫筆滑動塗抹 ================= */
  function applyBrushToDate(dateStr) {
    if (!dateStr) return;
    if (activeBrush === '__DETAIL__') {
      openDayModal(dateStr);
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

    state.entries[dateStr] = {
      ...existing,
      shiftId: activeBrush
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
      const dateStr = cell.dataset.date;
      if (activeBrush === '__DETAIL__') {
        openDayModal(dateStr);
        return;
      }
      isPainting = true;
      lastPaintedKey = dateStr;
      applyBrushToDate(dateStr);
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
    const shiftCounts = {};

    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const entry = state.entries[dateStr];
      if (!entry || !entry.shiftId) continue;

      const shift = getShiftById(entry.shiftId);
      if (!shift) continue;

      shiftCounts[shift.id] = (shiftCounts[shift.id] || 0) + 1;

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

    document.getElementById('statOtHours').textContent = formatNum(totalOtHours);
    document.getElementById('statOtMax').textContent = `/ ${otMaxHours} 小時`;
    document.getElementById('statOtPay').textContent = `$${finalPay.toLocaleString('zh-TW')}`;
    document.getElementById('statPayNote').textContent = `本月 $${otRate}/時｜上限 $${otMaxPay.toLocaleString('zh-TW')}`;

    const pct = otMaxHours > 0 ? Math.min(100, (totalOtHours / otMaxHours) * 100) : 0;
    const bar = document.getElementById('otProgressBar');
    bar.style.width = `${pct}%`;
    bar.classList.toggle('capped', isCapped);

    const capTag = document.getElementById('otCapTag');
    capTag.textContent = `已達 $${otMaxPay.toLocaleString('zh-TW')} 封頂`;
    capTag.classList.toggle('hidden', !isCapped);

    const extraEl = document.getElementById('statOtExtra');
    if (overflowHours > 0.05) {
      extraEl.textContent = `已溢出約 ${formatNum(overflowHours)} 小時（可改報補休／嘉獎）` + (customOtHoursSum > 0 ? `｜含實報 ${formatNum(customOtHoursSum)}h` : '');
    } else if (customOtHoursSum > 0) {
      extraEl.textContent = `含專案／國定假日實報 ${formatNum(customOtHoursSum)} 小時`;
    } else {
      extraEl.textContent = `基本工時 8h，一般每日上限 ${dailyOtCap}h`;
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
        chip.innerHTML = `<span class="dot" style="background:${shift.color}"></span>${escapeHtml(shift.name)}：<strong>${count} 天</strong>`;
        chipsContainer.appendChild(chip);
      }
    });
    if (!hasAny) {
      chipsContainer.innerHTML = `<span class="help-text">本月尚未排班，可按上方「⚡ 套用 4休2」或直接用畫筆點選日期。</span>`;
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

  function fillEmptyWithDefaultWork() {
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const defaultId = state.settings.defaultWorkShiftId || state.shifts[0]?.id;
    let filled = 0;

    for (let d = 1; d <= daysInMonth; d++) {
      const key = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (!state.entries[key] || !state.entries[key].shiftId) {
        state.entries[key] = {
          ...(state.entries[key] || {}),
          shiftId: defaultId
        };
        filled++;
      }
    }

    if (filled === 0) {
      showToast('本月已沒有空白日期');
      return;
    }
    markMonthDirty(viewYear, viewMonth);
    renderCalendar();
    renderStats();
    showToast(`已將 ${filled} 天空白日填入預設上班班別`);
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
    const customOtEnabled = document.getElementById('dayCustomOtCheck').checked;
    const customOtHours = document.getElementById('dayCustomOtHours').value.trim();
    const customTime = document.getElementById('dayCustomTime').value.trim();
    const note = document.getElementById('dayNoteInput').value.trim();

    if (!shiftId && !note && !customOtEnabled) {
      delete state.entries[activeDetailDateKey];
    } else {
      state.entries[activeDetailDateKey] = {
        shiftId,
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
  function openShiftManager() {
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
        ? '休假類（全天事件）'
        : `${s.start}–${s.end}${s.overnight ? ' (跨日)' : ''}｜預設超勤 ${s.otHours}h`;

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
    document.getElementById('shiftStart').value = s.start || '08:00';
    document.getElementById('shiftEnd').value = s.end || '20:00';
    document.getElementById('shiftOvernight').checked = !!s.overnight;
    document.getElementById('shiftOtHours').value = s.otHours ?? 0;
    document.getElementById('workTimeFields').classList.toggle('hidden', s.category === 'off');
    document.getElementById('btnResetShiftForm').classList.remove('hidden');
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
        state.shifts[idx] = { id, name, short, category, start, end, overnight, otHours, color };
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
    if (activeBrush === id) activeBrush = state.shifts[0].id;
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
    const offSel = document.getElementById('cfgDefaultOffShift');
    workSel.innerHTML = '';
    offSel.innerHTML = '';
    state.shifts.forEach((sh) => {
      const o1 = new Option(sh.name, sh.id);
      const o2 = new Option(sh.name, sh.id);
      workSel.appendChild(o1);
      offSel.appendChild(o2);
    });
    workSel.value = s.defaultWorkShiftId;
    offSel.value = s.defaultOffShiftId;

    updatePatternPreview();
    openModal('settingsModal');
  }

  function updatePatternPreview() {
    const anchor = document.getElementById('cfgAnchorDate').value;
    const w = Math.max(1, Number(document.getElementById('cfgWorkDays').value) || 4);
    const o = Math.max(1, Number(document.getElementById('cfgOffDays').value) || 2);
    const workShift = getShiftById(document.getElementById('cfgDefaultWorkShift').value);
    const offShift = getShiftById(document.getElementById('cfgDefaultOffShift').value);
    const previewEl = document.getElementById('patternPreview');

    if (!anchor) {
      previewEl.textContent = '請選擇基準日以預覽循環';
      return;
    }

    const total = Math.min(w + o, 8);
    const items = [];
    for (let i = 0; i < total; i++) {
      const d = addDays(anchor, i);
      const md = d.slice(5).replace('-', '/');
      const label = i < w ? (workShift?.short || '上班') : (offShift?.short || '輪休');
      items.push(`${md} ${label}`);
    }
    previewEl.textContent = `循環預覽：${items.join(' → ')}`;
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
      defaultOffShiftId: document.getElementById('cfgDefaultOffShift').value,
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

      const noteLines = [];
      if (entry.note) noteLines.push(entry.note);
      if (entry.customOtEnabled && entry.customOtHours !== '') {
        noteLines.push(`專案／國定假日實報超勤：${entry.customOtHours} 小時`);
      }

      if (shift.category === 'off') {
        events.push({
          date: dateStr,
          title: shift.name,
          allDay: true,
          description: noteLines.join('\n')
        });
      } else {
        let startTime = shift.start || '08:00';
        let endTime = shift.end || '20:00';
        let overnight = !!shift.overnight;

        // 若單日有自訂時間（例如 08:00-22:00）
        if (entry.customOtEnabled && entry.customTime && /^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/.test(entry.customTime)) {
          const [sT, eT] = entry.customTime.split('-').map((t) => t.trim().padStart(5, '0'));
          startTime = sT;
          endTime = eT;
          overnight = eT <= sT;
        }

        const endDate = overnight ? addDays(dateStr, 1) : dateStr;
        events.push({
          date: dateStr,
          title: shift.name,
          allDay: false,
          startISO: `${dateStr}T${startTime}:00+08:00`,
          endISO: `${endDate}T${endTime}:00+08:00`,
          description: noteLines.join('\n')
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
      showToast(`✅ 已同步 ${mKey} 共 ${data.created} 筆行程到「${data.calendarName}」日曆！`, 3500);
    } catch (err) {
      console.error(err);
      showToast(`❌ 同步失敗：${err.message}`, 4000);
    } finally {
      btn.disabled = false;
      txt.textContent = '☁️ 同步 Google 日曆';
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

  /* ================= 分享副日曆給老婆／家人 ================= */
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
      showToast(`💌 已共享「${calendarName}」給 ${email}！對方信箱會收到邀請通知`, 4200);
    } catch (err) {
      showToast(`❌ 共享失敗：${err.message}`, 4500);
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
      const notePart = entry.note ? `（${entry.note}）` : '';
      lines.push(`${viewMonth + 1}/${day}(${dow}) ${shift.name}${notePart}`);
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
      'PRODID:-//PoliceShiftApp//ZH-TW',
      'CALSCALE:GREGORIAN',
      'X-WR-TIMEZONE:Asia/Taipei'
    ];

    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

    events.forEach((ev, idx) => {
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:police-shift-${ev.date}-${idx}@local`);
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
    document.getElementById('btnFillDefault').addEventListener('click', fillEmptyWithDefaultWork);
    document.getElementById('btnSyncCalendar').addEventListener('click', syncCurrentMonthToGoogle);
    document.getElementById('btnManageShifts').addEventListener('click', openShiftManager);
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

    // 設定彈窗
    ['cfgWorkDays', 'cfgOffDays', 'cfgAnchorDate', 'cfgDefaultWorkShift', 'cfgDefaultOffShift'].forEach((id) => {
      document.getElementById(id).addEventListener('input', updatePatternPreview);
      document.getElementById(id).addEventListener('change', updatePatternPreview);
    });
    document.getElementById('btnSaveSettings').addEventListener('click', saveSettings);
    document.getElementById('btnTestGas').addEventListener('click', testGasConnection);
    document.getElementById('btnPullCloud').addEventListener('click', pullBackupFromCloud);
    document.getElementById('btnExportIcs').addEventListener('click', exportCurrentMonthIcs);
    document.getElementById('btnShareCalendar').addEventListener('click', shareCalendarWithFamily);
    document.getElementById('btnCopyText').addEventListener('click', copyMonthTextForLine);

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
})();
