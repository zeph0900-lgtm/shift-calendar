/**
 * 班表小幫手 - Google Apps Script 極速同步後端（Batch 批次打包 ＋ 差異比對）
 * 功能：
 * 1. 自動建立/尋找專屬「班表」副日曆
 * 2. 差異比對：未變動日期完全跳過；有變動或首次整月透過 Google Calendar Batch API 一次打包送出（約 1~3 秒）
 * 3. 自動備份班表與設定至 Google 雲端硬碟
 * 4. 共享「班表」副日曆給指定 Gmail（需於左側「服務＋」加入 Google Calendar API，或於日曆網頁版手動共用）
 */

const SYNC_TOKEN = ''; // 選填：若要設安全密碼，填入任意字串並與 App 設定頁一致
const BACKUP_FILE_NAME = 'shift-calendar-backup.json';

function doGet() {
  return jsonResponse({ ok: true, message: '班表小幫手極速同步 API 運作中' });
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents || '{}');

    if (SYNC_TOKEN && body.token !== SYNC_TOKEN) {
      return jsonResponse({ ok: false, error: '安全密碼錯誤' });
    }

    switch (body.action) {
      case 'ping':
        return jsonResponse({ ok: true, message: '連線正常' });

      case 'syncMonth':
        return handleSyncMonth(body);

      case 'getBackup':
        return handleGetBackup();

      case 'shareCalendar':
        return handleShareCalendar(body);

      default:
        return jsonResponse({ ok: false, error: '未知的操作：' + body.action });
    }
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || String(err) });
  }
}

/**
 * 取得或建立專屬副日曆（例如「班表」）
 */
function getOrCreateCalendar(calendarName) {
  const name = calendarName || '班表';
  const existing = CalendarApp.getCalendarsByName(name);
  if (existing && existing.length > 0) {
    return existing[0];
  }
  return CalendarApp.createCalendar(name, {
    summary: '由班表小幫手自動同步',
    timeZone: 'Asia/Taipei',
    color: CalendarApp.Color.BLUE
  });
}

function addOneDayYMD(ymd) {
  const p = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(p[0], p[1] - 1, p[2] + 1));
  return dt.getUTCFullYear() + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0') + '-' + String(dt.getUTCDate()).padStart(2, '0');
}

function buildEventSignature(item) {
  return [
    item.date || '',
    item.title || '',
    item.allDay ? '1' : '0',
    item.allDay ? '' : (item.startISO || ''),
    item.allDay ? '' : (item.endISO || ''),
    item.description || ''
  ].join('|');
}

/**
 * 同步指定月份班表（優先走 Calendar REST Batch API + 差異比對，約 1~3 秒完成）
 */
function handleSyncMonth(body) {
  const year = Number(body.year);
  const month = Number(body.month); // 1-12
  const calendarName = body.calendarName || '班表';
  const events = Array.isArray(body.events) ? body.events : [];
  const monthTag = year + '-' + String(month).padStart(2, '0');

  const cal = getOrCreateCalendar(calendarName);
  const calId = cal.getId();

  let result;
  try {
    result = syncMonthViaBatchApi(calId, year, month, monthTag, events);
  } catch (batchErr) {
    // 若 REST Batch 發生權限或暫時性錯誤，自動降級使用內建 CalendarApp，確保同步不失敗
    result = syncMonthViaCalendarApp(cal, year, month, monthTag, events);
  }

  // 順便備份資料到 Google 雲端硬碟
  if (body.backup) {
    saveBackupToDrive(body.backup);
  }

  return jsonResponse({
    ok: true,
    calendarName: cal.getName(),
    calendarId: calId,
    month: monthTag,
    created: result.created,
    deleted: result.deleted,
    unchanged: result.unchanged,
    mode: result.mode
  });
}

/**
 * 極速路徑：使用 Google Calendar REST API 查詢 + Batch 批次一次送出（差異比對）
 */
function syncMonthViaBatchApi(calId, year, month, monthTag, events) {
  const token = ScriptApp.getOAuthToken();
  const encodedCalId = encodeURIComponent(calId);

  const timeMin = new Date(year, month - 1, 1, 0, 0, 0).toISOString();
  const timeMax = new Date(year, month, 2, 0, 0, 0).toISOString();

  // 1. 單一請求撈出本月既有事件
  const listUrl =
    'https://www.googleapis.com/calendar/v3/calendars/' + encodedCalId + '/events' +
    '?singleEvents=false&maxResults=250' +
    '&timeMin=' + encodeURIComponent(timeMin) +
    '&timeMax=' + encodeURIComponent(timeMax);

  const listRes = UrlFetchApp.fetch(listUrl, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + token },
    muteHttpExceptions: true
  });

  if (listRes.getResponseCode() !== 200) {
    throw new Error('REST list failed: ' + listRes.getResponseCode());
  }

  const listData = JSON.parse(listRes.getContentText() || '{}');
  const existingItems = Array.isArray(listData.items) ? listData.items : [];

  // 2. 篩出屬於本系統該月份的舊事件，建立指紋對照表
  const oldBySig = {}; // sig -> [eventId, ...]
  existingItems.forEach(function (ev) {
    const priv = ev.extendedProperties && ev.extendedProperties.private ? ev.extendedProperties.private : {};
    if (priv.shiftCalMonth !== monthTag) return;
    const sig = priv.shiftSig || '__LEGACY__';
    if (!oldBySig[sig]) oldBySig[sig] = [];
    oldBySig[sig].push(ev.id);
  });

  // 3. 差異比對：完全一致的保留不動，只收集要新增與要刪除的項目
  const toCreate = [];
  let unchanged = 0;

  events.forEach(function (item) {
    const sig = buildEventSignature(item);
    if (oldBySig[sig] && oldBySig[sig].length > 0) {
      oldBySig[sig].pop(); // 配對成功，保留該筆不重建
      unchanged++;
    } else {
      toCreate.push({ item: item, sig: sig });
    }
  });

  const toDeleteIds = [];
  Object.keys(oldBySig).forEach(function (sig) {
    oldBySig[sig].forEach(function (id) {
      toDeleteIds.push(id);
    });
  });

  // 4. 若完全沒變動，直接結束（0 次寫入，不到 1 秒！）
  if (toDeleteIds.length === 0 && toCreate.length === 0) {
    return { created: 0, deleted: 0, unchanged: unchanged, mode: 'batch-diff' };
  }

  // 5. 打包成單一 Google Calendar Batch 請求（上限 50 筆一包，單月最多 62 筆會自動分最多 2 包）
  const ops = [];
  toDeleteIds.forEach(function (evId) {
    ops.push({
      method: 'DELETE',
      path: '/calendar/v3/calendars/' + encodedCalId + '/events/' + encodeURIComponent(evId),
      body: null
    });
  });

  toCreate.forEach(function (entry) {
    const item = entry.item;
    const payload = {
      summary: item.title,
      description: item.description || '',
      extendedProperties: {
        private: {
          shiftCalMonth: monthTag,
          shiftSig: entry.sig
        }
      }
    };
    if (item.allDay) {
      payload.start = { date: item.date };
      payload.end = { date: addOneDayYMD(item.date) };
    } else {
      payload.start = { dateTime: item.startISO, timeZone: 'Asia/Taipei' };
      payload.end = { dateTime: item.endISO, timeZone: 'Asia/Taipei' };
    }
    ops.push({
      method: 'POST',
      path: '/calendar/v3/calendars/' + encodedCalId + '/events',
      body: payload
    });
  });

  const CHUNK_SIZE = 45;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    executeCalendarBatch(token, ops.slice(i, i + CHUNK_SIZE));
  }

  return {
    created: toCreate.length,
    deleted: toDeleteIds.length,
    unchanged: unchanged,
    mode: 'batch-diff'
  };
}

function executeCalendarBatch(token, ops) {
  const boundary = 'batch_shift_cal_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
  const parts = ops.map(function (op, idx) {
    const lines = [
      '--' + boundary,
      'Content-Type: application/http',
      'Content-ID: <item-' + idx + '>',
      '',
      op.method + ' ' + op.path + ' HTTP/1.1'
    ];
    if (op.body) {
      lines.push('Content-Type: application/json; charset=UTF-8');
      lines.push('');
      lines.push(JSON.stringify(op.body));
    } else {
      lines.push('');
    }
    return lines.join('\r\n');
  });
  parts.push('--' + boundary + '--');

  const res = UrlFetchApp.fetch('https://www.googleapis.com/batch/calendar/v3', {
    method: 'post',
    contentType: 'multipart/mixed; boundary=' + boundary,
    headers: { Authorization: 'Bearer ' + token },
    payload: parts.join('\r\n'),
    muteHttpExceptions: true
  });

  if (res.getResponseCode() !== 200) {
    throw new Error('Batch failed: ' + res.getResponseCode());
  }
}

/**
 * 備援路徑：內建 CalendarApp（含差異比對）
 */
function syncMonthViaCalendarApp(cal, year, month, monthTag, events) {
  const rangeStart = new Date(year, month - 1, 1, 0, 0, 0);
  const rangeEnd = new Date(year, month, 2, 0, 0, 0);
  const oldEvents = cal.getEvents(rangeStart, rangeEnd);

  const oldBySig = {};
  oldEvents.forEach(function (ev) {
    if (ev.getTag('shiftCalMonth') !== monthTag) return;
    const sig = ev.getTag('shiftSig') || '__LEGACY__';
    if (!oldBySig[sig]) oldBySig[sig] = [];
    oldBySig[sig].push(ev);
  });

  let created = 0;
  let unchanged = 0;
  const toCreate = [];

  events.forEach(function (item) {
    const sig = buildEventSignature(item);
    if (oldBySig[sig] && oldBySig[sig].length > 0) {
      oldBySig[sig].pop();
      unchanged++;
    } else {
      toCreate.push({ item: item, sig: sig });
    }
  });

  let deleted = 0;
  Object.keys(oldBySig).forEach(function (sig) {
    oldBySig[sig].forEach(function (ev) {
      ev.deleteEvent();
      deleted++;
    });
  });

  toCreate.forEach(function (entry) {
    const item = entry.item;
    const options = item.description ? { description: item.description } : {};
    let createdEv;
    if (item.allDay) {
      const parts = item.date.split('-').map(Number);
      createdEv = cal.createAllDayEvent(item.title, new Date(parts[0], parts[1] - 1, parts[2]), options);
    } else {
      createdEv = cal.createEvent(item.title, new Date(item.startISO), new Date(item.endISO), options);
    }
    if (createdEv) {
      createdEv.setTag('shiftCalMonth', monthTag);
      createdEv.setTag('shiftSig', entry.sig);
      created++;
    }
  });

  return { created: created, deleted: deleted, unchanged: unchanged, mode: 'calendar-app-diff' };
}

/**
 * 分享副日曆給指定對象（唯讀權限，自動同步最新班表）
 */
function handleShareCalendar(body) {
  const email = (body.email || '').trim();
  const calendarName = body.calendarName || '班表';
  if (!email) {
    return jsonResponse({ ok: false, error: '請提供對方的 Gmail 信箱' });
  }

  const cal = getOrCreateCalendar(calendarName);

  if (typeof Calendar === 'undefined' || !Calendar.Acl) {
    return jsonResponse({
      ok: false,
      error: '請先在 Google Apps Script 左側「服務＋」加入「Google Calendar API」，或直接到 Google 日曆網頁版將「' + calendarName + '」共用給 ' + email
    });
  }

  Calendar.Acl.insert(
    {
      role: 'reader',
      scope: {
        type: 'user',
        value: email
      }
    },
    cal.getId()
  );

  return jsonResponse({
    ok: true,
    calendarName: cal.getName(),
    sharedWith: email
  });
}

function saveBackupToDrive(backupObj) {
  const content = JSON.stringify(backupObj);
  const files = DriveApp.getFilesByName(BACKUP_FILE_NAME);
  if (files.hasNext()) {
    files.next().setContent(content);
  } else {
    DriveApp.createFile(BACKUP_FILE_NAME, content, MimeType.PLAIN_TEXT);
  }
}

function handleGetBackup() {
  const files = DriveApp.getFilesByName(BACKUP_FILE_NAME);
  if (!files.hasNext()) {
    return jsonResponse({ ok: true, backup: null });
  }
  const text = files.next().getBlob().getDataAsString();
  return jsonResponse({ ok: true, backup: JSON.parse(text) });
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
