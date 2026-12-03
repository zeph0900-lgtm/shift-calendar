/**
 * 警務班表小幫手 - Google Apps Script 後端
 * 功能：
 * 1. 自動建立/尋找專屬「班表」副日曆並同步指定月份（支援跨日夜班 20-08、全天休假、單日備註）
 * 2. 將班表與自訂班別備份至 Google 雲端硬碟（換手機或電腦可一鍵還原）
 * 3. 一鍵將「班表」副日曆共享給老婆／家人（需在左側「服務＋」加入 Google Calendar API）
 */

const SYNC_TOKEN = ''; // 選填：若要設安全密碼，填入任意字串並與 App 設定頁一致
const BACKUP_FILE_NAME = 'police-shift-backup.json';

function doGet() {
  return jsonResponse({ ok: true, message: '警務班表小幫手 API 運作中' });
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
    summary: '由警務班表小幫手自動同步',
    timeZone: 'Asia/Taipei',
    color: CalendarApp.Color.BLUE
  });
}

/**
 * 同步指定月份班表到 Google 日曆副日曆
 */
function handleSyncMonth(body) {
  const year = Number(body.year);
  const month = Number(body.month); // 1-12
  const calendarName = body.calendarName || '班表';
  const events = Array.isArray(body.events) ? body.events : [];
  const monthTag = year + '-' + String(month).padStart(2, '0');

  const cal = getOrCreateCalendar(calendarName);

  // 查詢範圍涵蓋該月前後 1 天，並以 policeShiftMonth 標籤精準只刪除該月舊班表
  const rangeStart = new Date(year, month - 1, 1, 0, 0, 0);
  const rangeEnd = new Date(year, month, 2, 0, 0, 0);
  const oldEvents = cal.getEvents(rangeStart, rangeEnd);

  oldEvents.forEach(function (ev) {
    if (ev.getTag('policeShiftMonth') === monthTag) {
      ev.deleteEvent();
    }
  });

  // 建立本月新行程
  let created = 0;
  events.forEach(function (item) {
    let createdEv;
    const options = item.description ? { description: item.description } : {};

    if (item.allDay) {
      const parts = item.date.split('-').map(Number);
      const dayDate = new Date(parts[0], parts[1] - 1, parts[2]);
      createdEv = cal.createAllDayEvent(item.title, dayDate, options);
    } else {
      const startDt = new Date(item.startISO);
      const endDt = new Date(item.endISO);
      createdEv = cal.createEvent(item.title, startDt, endDt, options);
    }

    if (createdEv) {
      createdEv.setTag('policeShiftMonth', monthTag);
      created++;
    }
  });

  // 順便備份資料到 Google 雲端硬碟
  if (body.backup) {
    saveBackupToDrive(body.backup);
  }

  return jsonResponse({
    ok: true,
    calendarName: cal.getName(),
    calendarId: cal.getId(),
    month: monthTag,
    created: created
  });
}

/**
 * 分享副日曆給老婆／家人（唯讀權限，自動同步最新班表）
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
