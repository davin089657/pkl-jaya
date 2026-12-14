var FOLDER_NAME = 'PKL_JAYA_SYNC';
var DB_FILE = 'db.json';

function getFolder() {
  var it = DriveApp.getFoldersByName(FOLDER_NAME);
  if (it.hasNext()) return it.next();
  return DriveApp.createFolder(FOLDER_NAME);
}

function loadDb() {
  var folder = getFolder();
  var it = folder.getFilesByName(DB_FILE);
  if (it.hasNext()) {
    try {
      return JSON.parse(it.next().getBlob().getDataAsString());
    } catch (e) {}
  }
  return { reports: [], deletions: [], revision: 0 };
}

function saveDb(db) {
  var folder = getFolder();
  var text = JSON.stringify(db);
  var it = folder.getFilesByName(DB_FILE);
  if (it.hasNext()) {
    it.next().setContent(text);
  } else {
    folder.createFile(DB_FILE, text);
  }
}

function api(action, p) {
  if (action === 'status') {
    var db = loadDb();
    return { revision: db.revision || 0, count: db.reports.length };
  }

  if (action === 'getAll') {
    var db2 = loadDb();
    return { reports: db2.reports, deletions: db2.deletions, count: db2.reports.length };
  }

  if (action === 'push') {
    var db3 = loadDb();
    var deviceId = String(p.deviceId || '');
    var sender = String(p.sender || '');
    var events = Array.isArray(p.events) ? p.events : [];
    if (events.length > 0) db3.revision = (db3.revision || 0) + 1;
    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      if (ev && ev.type === 'upsert' && ev.item && ev.item.id != null) {
        var id = String(ev.item.id);
        var deletedByOthers = db3.deletions.some(function (d) {
          return String(d.id) === id && d.deviceId !== deviceId;
        });
        if (deletedByOthers) continue;
        db3.reports = db3.reports.filter(function (r) { return String(r.id) !== id; });
        db3.reports.push({
          id: id,
          title: ev.item.title != null ? String(ev.item.title) : '',
          from: ev.item.from != null ? String(ev.item.from) : '',
          date: ev.item.date != null ? String(ev.item.date) : '',
          priority: ev.item.priority || 'Sedang',
          desc: ev.item.desc != null ? String(ev.item.desc) : '',
          image: ev.item.image != null ? String(ev.item.image) : null,
          sender: sender || ev.item.sender || 'Tanpa Nama',
          ownerDevice: deviceId,
          syncedAt: Date.now()
        });
      } else if (ev && ev.type === 'delete' && ev.id != null) {
        var did = String(ev.id);
        db3.reports = db3.reports.filter(function (r) { return String(r.id) !== did; });
        var exists = false;
        for (var j = 0; j < db3.deletions.length; j++) {
          if (String(db3.deletions[j].id) === did && db3.deletions[j].deviceId === deviceId) {
            exists = true;
            break;
          }
        }
        if (!exists) db3.deletions.push({ id: did, deviceId: deviceId });
      }
    }
    if (db3.deletions.length > 1000) db3.deletions = db3.deletions.slice(-500);
    saveDb(db3);
    return { ok: true, count: db3.reports.length, revision: db3.revision };
  }

  if (action === 'upload-photo') {
    var pid = String(p.photoId != null ? p.photoId : 'p' + Date.now());
    var mime = p.mime || 'image/jpeg';
    var b64 = String(p.base64 || '');
    if (!b64) return { ok: false, error: 'base64 kosong' };
    var ext = mime.indexOf('png') >= 0 ? 'png' : 'jpg';
    var folder = getFolder();
    var name = 'photo_' + pid + '.' + ext;
    var blob = Utilities.newBlob(Utilities.base64Decode(b64), mime, name);
    var it3 = folder.getFilesByName(name);
    var file;
    if (it3.hasNext()) {
      file = it3.next();
      file.setBlob(blob);
    } else {
      file = folder.createFile(blob);
    }
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return { ok: true, url: 'https://drive.google.com/uc?export=view&id=' + file.getId() };
  }

  return { ok: false, error: 'aksi tidak dikenal: ' + action };
}

function doGet() {
  return ContentService.createTextOutput(JSON.stringify(api('status', {})))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    var body = (e && e.postData && e.postData.contents) || '';
    var payload = JSON.parse(body);
    return ContentService.createTextOutput(JSON.stringify(api(String(payload.action || ''), payload)))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}