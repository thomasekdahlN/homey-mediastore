/* global Homey */
var _homey;
var allFolders;
var currentFolder;
var files;
var selected;
var page;
var perPage;
var sortMode;
var viewMode;        // 'grid' | 'list'
var modalZoom;       // current zoom level (1 = 100 %)
var pinchStartDist;  // distance between two touch points when pinch started
var pinchStartZoom;  // zoom level when pinch started
var galleryList;     // files shown in the modal's prev/next navigation
var galleryIndex;    // index of the currently viewed file within galleryList
var currentModalFile; // file object currently shown in the modal
var swipeStartX;     // touch X at the start of a possible swipe
var swipeStartY;     // touch Y at the start of a possible swipe
var swipeStartTime;  // Date.now() at the start of a possible swipe
var swipeActive;     // whether a single-finger swipe is currently being tracked
var panX;            // current image pan offset in px
var panY;
var panActive;       // whether a single-finger/mouse pan is currently being tracked
var panPointerStartX; // pointer position when the pan gesture started
var panPointerStartY;
var panOriginX;      // panX/panY at the moment the pan gesture started
var panOriginY;

// ── Helpers ──────────────────────────────────────────────────────────────────

function t(key, fallback) {
  try {
    if (_homey && typeof _homey.__ === 'function') {
      const v = _homey.__(key);
      if (v && v !== key) return v;
    }
  } catch (e) { /* ignore */ }
  return fallback;
}

function api(method, path, body) {
  return new Promise(function (resolve, reject) {
    const cb = function (err, result) { return err ? reject(err) : resolve(result); };
    if (body !== undefined && body !== null) {
      _homey.api(method, path, body, cb);
    } else {
      _homey.api(method, path, cb);
    }
  });
}

function enc(v) { return encodeURIComponent(v); }
function $(id) { return document.getElementById(id); }
function show(id) { $(id).classList.remove('hide'); }
function hide(id) { $(id).classList.add('hide'); }

/** Native window.confirm() does not reliably show/return inside Homey's settings
 *  webview, so this renders its own confirm dialog instead of depending on it
 *  (or on a Homey.confirm() that may not behave the same way on every platform). */
function appConfirm(message) {
  return new Promise(function (resolve) {
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    overlay.innerHTML =
      '<div class="confirm-box">' +
      '<div class="confirm-msg"></div>' +
      '<div class="confirm-actions">' +
      '<button class="secondary confirm-cancel"></button>' +
      '<button class="danger confirm-ok"></button>' +
      '</div>' +
      '</div>';
    overlay.querySelector('.confirm-msg').textContent = message;
    overlay.querySelector('.confirm-cancel').textContent = t('settings.cancel', 'Cancel');
    overlay.querySelector('.confirm-ok').textContent = t('settings.ok', 'OK');
    document.body.appendChild(overlay);
    function done(result) {
      overlay.remove();
      resolve(result);
    }
    overlay.querySelector('.confirm-cancel').onclick = function () { done(false); };
    overlay.querySelector('.confirm-ok').onclick = function () { done(true); };
    overlay.onclick = function (e) { if (e.target === overlay) done(false); };
  });
}

function fmtBytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(n) / Math.log(1024));
  return (n / Math.pow(1024, i)).toFixed(i ? 1 : 0) + ' ' + u[i];
}
function fmtDate(iso) {
  if (!iso) return '-';
  return new Date(iso).toLocaleString();
}

// ── Translations ──────────────────────────────────────────────────────────────

function applyTranslations() {
  $('t-title').textContent = t('settings.title', 'Media Store');
  $('t-intro').textContent = t('settings.intro', 'Browse and manage media stored from your Flows.');
  $('t-app-settings-title').textContent = t('settings.appSettings', 'App settings');
  $('t-createfolder').textContent = t('settings.createFolder', 'Create folder');
  $('t-about-title').textContent = t('settings.aboutTitle', 'About this app');
  $('t-purpose').textContent = t('settings.purpose', "The main purpose of Media Store is to use Homey's small internal storage as efficiently as possible, without complex setups with external storage such as SMB, FTP, SFTP, Google Drive or OneDrive. We want to keep it simple and always working, and automatic cleanup routines keep the storage from filling up. If you want to store files somewhere other than on your Homey, look for another app.");
  $('create-folder').textContent = t('settings.create', 'Create');
  $('storage-label').textContent = t('settings.storageUsed', 'Storage used');
  $('t-upload').textContent = t('settings.upload', 'Upload');
  $('t-sort').textContent = t('settings.sort', 'Sort');
  $('t-from').textContent = t('settings.from', 'From');
  $('t-to').textContent = t('settings.to', 'To');
  $('t-perpage').textContent = t('settings.perPage', 'Per page');
  $('t-selectall').textContent = t('settings.selectAll', 'Select all');
  $('t-folder-settings-title').textContent = t('settings.folderSettings', 'Folder settings');
  $('t-view-filter').textContent = t('settings.viewFilter', 'View & filter');
  $('t-retention').textContent = t('settings.retention', 'Retention');
  $('t-maxage').textContent = t('settings.maxAgeDays', 'Delete files older than (days, 0 = off)');
  $('t-maxcount').textContent = t('settings.maxCount', 'Keep newest N files (0 = off)');
  $('t-maxsize').textContent = t('settings.maxTotalMB', 'Max total size MB (0 = off)');
  $('t-lowstorage').textContent = t('settings.lowStorage', 'Delete oldest when storage used reaches (%)');
  $('save-retention').textContent = t('settings.save', 'Save');
  $('t-folder-actions').textContent = t('settings.folderActions', 'Folder');
  $('t-add-subfolder').textContent = t('settings.newSubfolder', 'New subfolder');
  $('t-rename').textContent = t('settings.rename', 'Rename');
  $('t-delete-folder').textContent = t('settings.deleteFolder', 'Delete folder');
  $('modal-copy').title = t('settings.copyUrl', 'Copy URL');
  $('modal-download').title = t('settings.download', 'Download');
  $('modal-close').title = t('settings.close', 'Close');
  $('modal-prev').title = t('settings.prev', 'Prev');
  $('modal-next').title = t('settings.next', 'Next');

  const sortSel = $('sort');
  sortSel.innerHTML =
    '<option value="newest">' + t('settings.sortNewest', 'Newest first') + '</option>' +
    '<option value="oldest">' + t('settings.sortOldest', 'Oldest first') + '</option>' +
    '<option value="name">' + t('settings.sortName', 'Name') + '</option>' +
    '<option value="size">' + t('settings.sortSize', 'Size') + '</option>';
}

// ── Folder cards ──────────────────────────────────────────────────────────────

function makeFolderCard(f) {
  const el = document.createElement('div');
  el.className = 'folder';
  el.innerHTML = '<div class="name"></div>' +
    '<div class="muted">' + f.count + ' ' + t('settings.files', 'files') + ' \u00b7 ' + fmtBytes(f.totalSize) + '</div>' +
    '<div class="muted">' + t('settings.newest', 'Newest') + ': ' + fmtDate(f.newest) + '</div>';
  el.querySelector('.name').textContent = f.folder;
  el.onclick = function () { openFolder(f.folder).catch(function (e) { _homey.alert(String(e)); }); };
  return el;
}

// ── Overview ──────────────────────────────────────────────────────────────────

async function loadOverview() {
  const data = await api('GET', '/overview');
  allFolders = data.folders;
  if (data.storage) {
    const pct = Math.round(data.storage.usedPercent);
    $('storage-bar').style.width = pct + '%';
    $('storage-text').textContent = pct + '% \u2014 ' + fmtBytes(data.storage.usedBytes) + ' / ' + fmtBytes(data.storage.totalBytes);
  } else {
    $('storage-text').textContent = '';
  }
  const wrap = $('folders');
  wrap.innerHTML = '';
  if (!data.folders.length) {
    show('no-folders');
    $('no-folders').textContent = t('settings.noFolders', 'No media stored yet. Use the Flow cards to store images or text.');
  } else {
    hide('no-folders');
  }
  data.folders.forEach(function (f) { wrap.appendChild(makeFolderCard(f)); });
}

// ── Folder view ───────────────────────────────────────────────────────────────

function renderBreadcrumb(folder) {
  const wrap = $('crumbs');
  wrap.innerHTML = '';
  const home = document.createElement('a');
  home.textContent = t('settings.home', 'Home');
  home.onclick = goOverview;
  wrap.appendChild(home);
  const parts = folder.split('/');
  let acc = '';
  parts.forEach(function (p) {
    acc = acc ? acc + '/' + p : p;
    const sep = document.createElement('span');
    sep.className = 'sep';
    sep.textContent = '/';
    wrap.appendChild(sep);
    const a = document.createElement('a');
    a.textContent = p;
    const target = acc;
    a.onclick = function () { openFolder(target).catch(function (e) { _homey.alert(String(e)); }); };
    wrap.appendChild(a);
  });
}

function renderSubfolders(folder) {
  const wrap = $('subfolders');
  wrap.innerHTML = '';
  const depth = folder.split('/').length;
  const children = allFolders.filter(function (f) {
    return f.folder.startsWith(folder + '/') && f.folder.split('/').length === depth + 1;
  });
  children.forEach(function (f) { wrap.appendChild(makeFolderCard(f)); });
}

async function openFolder(folder) {
  currentFolder = folder;
  selected.clear();
  page = 1;
  $('folder-title').textContent = folder;
  $('folder-settings-subtitle').textContent = folder;
  hide('view-overview');
  hide('view-app-settings');
  hide('view-folder-settings');
  show('view-folder');
  renderBreadcrumb(folder);
  renderSubfolders(folder);
  await loadFiles();
}

function goOverview() {
  hide('view-folder');
  hide('view-folder-settings');
  hide('view-app-settings');
  show('view-overview');
  loadOverview().catch(function (e) { _homey.alert(String(e)); });
}

// ── App settings view ─────────────────────────────────────────────────────────

function openAppSettings() {
  hide('view-overview');
  show('view-app-settings');
}

function closeAppSettings() {
  hide('view-app-settings');
  show('view-overview');
}

// ── Folder settings view ──────────────────────────────────────────────────────

async function openFolderSettings() {
  const s = await api('GET', '/settings/folders/' + enc(currentFolder));
  if (s) {
    $('max-age').value = s.maxAgeDays != null ? s.maxAgeDays : 0;
    $('max-count').value = s.maxCount != null ? s.maxCount : 0;
    $('max-size').value = s.maxTotalMB != null ? s.maxTotalMB : 0;
    $('low-storage').value = s.lowStoragePercent != null ? s.lowStoragePercent : 0;
  }
  hide('view-folder');
  show('view-folder-settings');
}

function closeFolderSettings() {
  hide('view-folder-settings');
  show('view-folder');
}

// ── Files ─────────────────────────────────────────────────────────────────────

async function loadFiles() {
  files = await api('GET', '/folders/' + enc(currentFolder));
  renderFiles();
}

function processed() {
  let list = files.slice();
  const fromVal = $('from').value ? new Date($('from').value + 'T00:00:00').getTime() : null;
  const toVal = $('to').value ? new Date($('to').value + 'T23:59:59').getTime() : null;
  if (fromVal) list = list.filter(function (f) { return new Date(f.created).getTime() >= fromVal; });
  if (toVal) list = list.filter(function (f) { return new Date(f.created).getTime() <= toVal; });
  if (sortMode === 'oldest') list.sort(function (a, b) { return a.filename.localeCompare(b.filename); });
  else if (sortMode === 'name') list.sort(function (a, b) { return a.filename.localeCompare(b.filename); });
  else if (sortMode === 'size') list.sort(function (a, b) { return b.size - a.size; });
  else list.sort(function (a, b) { return b.filename.localeCompare(a.filename); });
  return list;
}

function renderFiles() {
  const list = processed();
  $('folder-sub').textContent = list.length + ' ' + t('settings.files', 'files');
  const container = $('files');
  container.innerHTML = '';
  container.className = viewMode === 'list' ? 'file-list' : 'file-grid';
  if (!list.length) {
    show('no-files'); hide('pager');
    $('no-files').textContent = t('settings.noFiles', 'This folder is empty.');
    return;
  }
  hide('no-files');
  const pages = Math.ceil(list.length / perPage);
  if (page > pages) page = pages;
  const slice = list.slice((page - 1) * perPage, page * perPage);
  slice.forEach(function (file) { container.appendChild(makeTile(file)); });
  renderPager(list.length, pages);
}

function makeTile(file) {
  const isSel = selected.has(file.filename);
  const tile = document.createElement('div');
  tile.className = 'tile' + (isSel ? ' sel' : '');

  const phIcon = file.isImage ? '\uD83D\uDDBC\uFE0F' : '\uD83D\uDCC4';

  if (viewMode === 'list') {
    // List layout: [checkbox] [thumb/icon] [name + meta]
    tile.innerHTML =
      '<input type="checkbox" class="pick"' + (isSel ? ' checked' : '') + ' />' +
      '<div class="ph">' + phIcon + '</div>' +
      '<div class="meta"><div class="fn"></div><div>' + fmtDate(file.created) + ' \u00b7 ' + fmtBytes(file.size) + '</div></div>';
    tile.querySelector('.fn').textContent = file.filename;
  } else {
    // Grid layout
    tile.innerHTML =
      '<input type="checkbox" class="pick"' + (isSel ? ' checked' : '') + ' />' +
      '<div class="ph">' + phIcon + '</div>' +
      '<div class="meta"></div>';
    tile.querySelector('.meta').textContent = fmtDate(file.created) + ' \u00b7 ' + fmtBytes(file.size);
  }

  tile.querySelector('.pick').onchange = function (e) {
    if (e.target.checked) selected.add(file.filename);
    else selected.delete(file.filename);
    tile.classList.toggle('sel', e.target.checked);
  };
  tile.querySelector('.ph').onclick = function () { viewFile(file); };

  if (file.isImage) loadThumb(tile, file);
  return tile;
}

function renderPager(total, pages) {
  if (pages <= 1) { hide('pager'); return; }
  show('pager');
  $('page-info').textContent = t('settings.page', 'Page') + ' ' + page + ' / ' + pages + ' \u00b7 ' + total;
  $('prev').disabled = page <= 1;
  $('next').disabled = page >= pages;
}

async function loadThumb(tile, file) {
  try {
    const d = await api('GET', '/folders/' + enc(currentFolder) + '/' + enc(file.filename) + '/data');
    if (!d.base64) return;
    const img = document.createElement('img');
    img.className = 'thumb';
    img.src = 'data:' + d.mime + ';base64,' + d.base64;
    img.onclick = function () { viewFile(file); };
    const ph = tile.querySelector('.ph');
    if (ph) ph.replaceWith(img);
  } catch (e) { /* ignore thumb errors */ }
}

// ── Gallery viewer ───────────────────────────────────────────────────────────

/** Opens the modal on `file` and sets up prev/next navigation across the
 *  currently filtered/sorted file list, so the viewer behaves like a gallery. */
function viewFile(file) {
  galleryList = processed();
  const idx = galleryList.findIndex(function (f) { return f.filename === file.filename; });
  openGalleryAt(idx >= 0 ? idx : 0).catch(function (e) { _homey.alert(String(e)); });
}

async function openGalleryAt(index) {
  if (!galleryList.length) return;
  galleryIndex = ((index % galleryList.length) + galleryList.length) % galleryList.length;
  const file = galleryList[galleryIndex];
  currentModalFile = file;
  updateModalChrome();
  const d = await api('GET', '/folders/' + enc(currentFolder) + '/' + enc(file.filename) + '/data');
  if (d.isImage) openImageModal('data:' + d.mime + ';base64,' + d.base64);
  else openTextModal(d.text || '');
}

function updateModalChrome() {
  $('modal-info').textContent = currentModalFile
    ? currentModalFile.filename + ' · ' + (galleryIndex + 1) + ' / ' + galleryList.length
    : '';
  const multi = galleryList.length > 1;
  $('modal-prev').classList.toggle('hide', !multi);
  $('modal-next').classList.toggle('hide', !multi);
}

// ── File actions ──────────────────────────────────────────────────────────────

async function copyUrl(file) {
  try {
    await navigator.clipboard.writeText(file.url);
    _homey.alert(t('settings.copied', 'URL copied'));
  } catch (e) {
    _homey.alert(file.url);
  }
}

/** Opens the file's own public URL rather than building a data: URI and
 *  simulating a click on a download link — that trick does not reliably save
 *  anything on phones (Homey's app webview and mobile browsers tend to just
 *  ignore the `download` attribute, especially for large base64 payloads).
 *  Opening the real URL lets the phone's browser handle it the normal way
 *  (save/share sheet, or its own download UI). */
function downloadFile(file) {
  if (!file.url) {
    _homey.alert(t('settings.noUrl', 'No URL available for this file.'));
    return;
  }
  if (_homey && typeof _homey.popup === 'function') {
    _homey.popup(file.url);
  } else {
    window.open(file.url, '_blank');
  }
}

async function deleteSelected() {
  if (!selected.size) return;
  const ok = await appConfirm(t('settings.confirmDeleteSelected', 'Delete the selected files?'));
  if (!ok) return;
  for (const filename of Array.from(selected)) {
    await api('DELETE', '/folders/' + enc(currentFolder) + '/' + enc(filename));
  }
  selected.clear();
  $('select-all').checked = false;
  await loadFiles();
}

function fileToBase64(file) {
  return new Promise(function (resolve, reject) {
    const reader = new FileReader();
    reader.onload = function () { resolve(String(reader.result).split(',')[1]); };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function uploadFiles(fileList) {
  for (const file of Array.from(fileList)) {
    const base64 = await fileToBase64(file);
    await api('POST', '/folders/' + enc(currentFolder) + '/upload', { filename: file.name, base64: base64 });
  }
  await loadFiles();
}

// ── Modal & zoom ──────────────────────────────────────────────────────────────

/** Re-applies the current zoom + pan as a single transform. Pan is expressed in
 *  screen pixels and placed outside the scale() so it moves the image exactly
 *  as far as the finger/mouse moves, regardless of zoom level. */
function applyModalTransform() {
  $('modal-img').style.transform = 'translate(' + panX + 'px, ' + panY + 'px) scale(' + modalZoom + ')';
}

/** Keeps the pan offset from dragging the image past its own edge, using the
 *  image's actual on-screen (post-scale) size vs. its container. */
function clampPan() {
  const img = $('modal-img');
  const wrap = $('modal-img-wrap');
  const imgRect = img.getBoundingClientRect();
  const wrapRect = wrap.getBoundingClientRect();
  const maxPanX = Math.max(0, (imgRect.width - wrapRect.width) / 2);
  const maxPanY = Math.max(0, (imgRect.height - wrapRect.height) / 2);
  panX = Math.min(maxPanX, Math.max(-maxPanX, panX));
  panY = Math.min(maxPanY, Math.max(-maxPanY, panY));
}

function applyModalZoom(z) {
  modalZoom = Math.min(8, Math.max(0.5, z));
  if (modalZoom <= 1) { panX = 0; panY = 0; }
  applyModalTransform();
  clampPan();
  applyModalTransform();
  $('zoom-label').textContent = Math.round(modalZoom * 100) + '%';
  if (!panActive) $('modal-img').style.cursor = modalZoom > 1 ? 'grab' : '';
}

function startPan(x, y) {
  panActive = true;
  panPointerStartX = x;
  panPointerStartY = y;
  panOriginX = panX;
  panOriginY = panY;
  $('modal-img').style.transition = 'none';
  $('modal-img').style.cursor = 'grabbing';
}

function movePan(x, y) {
  panX = panOriginX + (x - panPointerStartX);
  panY = panOriginY + (y - panPointerStartY);
  clampPan();
  applyModalTransform();
}

function endPan() {
  panActive = false;
  $('modal-img').style.transition = '';
  $('modal-img').style.cursor = modalZoom > 1 ? 'grab' : '';
}

function openImageModal(src) {
  modalZoom = 1;
  panX = 0;
  panY = 0;
  const img = $('modal-img');
  img.src = src;
  img.style.transition = '';
  img.style.cursor = '';
  applyModalTransform();
  show('modal-img-wrap');
  hide('modal-text');
  show('modal-zoom-bar');
  $('zoom-label').textContent = '100%';
  $('modal').classList.add('open');
}

function openTextModal(text) {
  $('modal-text').textContent = text;
  show('modal-text');
  hide('modal-img-wrap');
  hide('modal-zoom-bar');
  $('modal').classList.add('open');
}

function closeModal() {
  $('modal').classList.remove('open');
  $('modal-img').src = '';
  panX = 0;
  panY = 0;
  $('modal-img').style.transform = 'scale(1)';
  $('modal-img').style.cursor = '';
  currentModalFile = null;
  galleryList = [];
  galleryIndex = -1;
  $('modal-info').textContent = '';
}

function touchDist(touches) {
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  return Math.sqrt(dx * dx + dy * dy);
}

var SWIPE_MIN_DISTANCE = 50;
var SWIPE_MAX_DURATION_MS = 600;

function setupModalGestures() {
  const modal = $('modal');
  modal.addEventListener('touchstart', function (e) {
    if (e.touches.length === 2) {
      pinchStartDist = touchDist(e.touches);
      pinchStartZoom = modalZoom;
      swipeActive = false;
      panActive = false;
      $('modal-img').style.transition = 'none';
      e.preventDefault();
    } else if (e.touches.length === 1 && !e.target.closest('button')) {
      if (modalZoom > 1) {
        // Zoomed in: a single finger drags the image around instead of
        // paging to the next/previous file.
        startPan(e.touches[0].clientX, e.touches[0].clientY);
      } else {
        // Only treat a single-finger drag as a swipe when not zoomed in, and
        // not when the touch started on a button — otherwise a tap that
        // drifts a few pixels (very common when reaching for an edge button)
        // gets preventDefault()'d in touchmove below, which cancels the
        // browser's synthesized click and makes the button seem unresponsive.
        swipeStartX = e.touches[0].clientX;
        swipeStartY = e.touches[0].clientY;
        swipeStartTime = Date.now();
        swipeActive = true;
      }
    } else {
      swipeActive = false;
    }
  }, { passive: false });

  modal.addEventListener('touchmove', function (e) {
    if (e.touches.length === 2) {
      const dist = touchDist(e.touches);
      applyModalZoom(pinchStartZoom * (dist / pinchStartDist));
      e.preventDefault();
    } else if (panActive && e.touches.length === 1) {
      movePan(e.touches[0].clientX, e.touches[0].clientY);
      e.preventDefault();
    } else if (swipeActive && e.touches.length === 1) {
      const dx = e.touches[0].clientX - swipeStartX;
      const dy = e.touches[0].clientY - swipeStartY;
      if (Math.abs(dx) > Math.abs(dy)) e.preventDefault();
    }
  }, { passive: false });

  modal.addEventListener('touchend', function (e) {
    $('modal-img').style.transition = '';
    if (panActive) { endPan(); return; }
    if (!swipeActive) return;
    swipeActive = false;
    const touch = e.changedTouches[0];
    if (!touch || galleryList.length <= 1) return;
    const dx = touch.clientX - swipeStartX;
    const dy = touch.clientY - swipeStartY;
    const elapsed = Date.now() - swipeStartTime;
    if (elapsed > SWIPE_MAX_DURATION_MS) return;
    if (Math.abs(dx) < SWIPE_MIN_DISTANCE || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    const next = dx < 0 ? galleryIndex + 1 : galleryIndex - 1;
    openGalleryAt(next).catch(function (er) { _homey.alert(String(er)); });
  });

  modal.addEventListener('touchcancel', function () {
    swipeActive = false;
    if (panActive) endPan();
  });

  // Mouse-drag panning, for the settings page opened in a desktop browser.
  const img = $('modal-img');
  let mouseDragging = false;
  img.addEventListener('mousedown', function (e) {
    if (modalZoom <= 1) return;
    mouseDragging = true;
    startPan(e.clientX, e.clientY);
    e.preventDefault();
  });
  window.addEventListener('mousemove', function (e) {
    if (!mouseDragging) return;
    movePan(e.clientX, e.clientY);
  });
  window.addEventListener('mouseup', function () {
    if (!mouseDragging) return;
    mouseDragging = false;
    endPan();
  });
}

// ── Boot ──────────────────────────────────────────────────────────────────────

function onHomeyReady(Homey) {
  _homey = Homey;
  allFolders = [];
  currentFolder = null;
  files = [];
  selected = new Set();
  page = 1;
  perPage = 50;
  sortMode = 'newest';
  viewMode = 'grid';
  modalZoom = 1;
  pinchStartDist = 0;
  pinchStartZoom = 1;
  galleryList = [];
  galleryIndex = -1;
  currentModalFile = null;
  swipeStartX = 0;
  swipeStartY = 0;
  swipeStartTime = 0;
  swipeActive = false;
  panX = 0;
  panY = 0;
  panActive = false;
  panPointerStartX = 0;
  panPointerStartY = 0;
  panOriginX = 0;
  panOriginY = 0;

  applyTranslations();
  setupModalGestures();

  // Overview ⚙ → App settings
  $('app-settings-btn').onclick = openAppSettings;
  $('back-app-settings').onclick = closeAppSettings;

  // Overview
  $('create-folder').onclick = async function () {
    const name = $('new-folder').value.trim();
    if (!name) return;
    try {
      await api('POST', '/folders', { folder: name });
      $('new-folder').value = '';
      await loadOverview();
    } catch (e) { _homey.alert(String(e)); }
  };

  // Folder view navigation
  $('back').onclick = goOverview;
  $('folder-settings-btn').onclick = function () {
    openFolderSettings().catch(function (e) { _homey.alert(String(e)); });
  };

  // Upload
  $('upload-btn').onclick = function () { $('upload-input').click(); };
  $('upload-input').onchange = async function (e) {
    if (e.target.files.length) await uploadFiles(e.target.files);
    e.target.value = '';
  };

  // View toggle
  $('btn-grid').onclick = function () {
    viewMode = 'grid';
    $('btn-grid').classList.add('active');
    $('btn-list').classList.remove('active');
    renderFiles();
  };
  $('btn-list').onclick = function () {
    viewMode = 'list';
    $('btn-list').classList.add('active');
    $('btn-grid').classList.remove('active');
    renderFiles();
  };

  // Filters & pager
  $('sort').onchange = function (e) { sortMode = e.target.value; page = 1; renderFiles(); };
  $('from').onchange = function () { page = 1; renderFiles(); };
  $('to').onchange = function () { page = 1; renderFiles(); };
  $('per-page').onchange = function (e) { perPage = Number(e.target.value); page = 1; renderFiles(); };
  $('prev').onclick = function () { if (page > 1) { page -= 1; renderFiles(); } };
  $('next').onclick = function () { page += 1; renderFiles(); };

  // Selection
  $('select-all').onchange = function (e) {
    const list = processed().slice((page - 1) * perPage, page * perPage);
    if (e.target.checked) list.forEach(function (f) { selected.add(f.filename); });
    else list.forEach(function (f) { selected.delete(f.filename); });
    renderFiles();
  };
  $('delete-selected').onclick = function () {
    deleteSelected().catch(function (e) { _homey.alert(String(e)); });
  };

  // Folder settings view
  $('back-settings').onclick = closeFolderSettings;

  $('save-retention').onclick = async function () {
    try {
      await api('PUT', '/settings/folders/' + enc(currentFolder), {
        maxAgeDays: Number($('max-age').value),
        maxCount: Number($('max-count').value),
        maxTotalMB: Number($('max-size').value),
        lowStoragePercent: Number($('low-storage').value),
      });
      _homey.alert(t('settings.saved', 'Saved'));
    } catch (e) { _homey.alert(String(e)); }
  };

  $('add-subfolder').onclick = async function () {
    const name = prompt(t('settings.newSubfolderPrompt', 'Subfolder name:'));
    if (!name) return;
    try {
      await api('POST', '/folders', { folder: currentFolder + '/' + name });
      await loadOverview();
      await openFolder(currentFolder);
    } catch (e) { _homey.alert(String(e)); }
  };

  $('rename-folder').onclick = async function () {
    const name = prompt(t('settings.renamePrompt', 'New folder path:'), currentFolder);
    if (!name || name === currentFolder) return;
    try {
      const res = await api('PUT', '/folders/' + enc(currentFolder) + '/rename', { name: name });
      await loadOverview();
      await openFolder(res.folder);
    } catch (e) { _homey.alert(String(e)); }
  };

  $('delete-folder').onclick = async function () {
    const ok = await appConfirm(t('settings.confirmDeleteFolder', 'Delete this folder and all its files?'));
    if (!ok) return;
    try {
      await api('DELETE', '/folders/' + enc(currentFolder));
      goOverview();
    } catch (e) { _homey.alert(String(e)); }
  };

  // Modal (gallery viewer)
  $('modal-close').onclick = closeModal;
  $('modal').onclick = function (e) { if (e.target.id === 'modal') closeModal(); };
  $('zoom-in').onclick = function () { applyModalZoom(modalZoom + 0.5); };
  $('zoom-out').onclick = function () { applyModalZoom(modalZoom - 0.5); };
  $('modal-copy').onclick = function () { if (currentModalFile) copyUrl(currentModalFile); };
  $('modal-download').onclick = function () { if (currentModalFile) downloadFile(currentModalFile); };
  $('modal-prev').onclick = function () { openGalleryAt(galleryIndex - 1).catch(function (e) { _homey.alert(String(e)); }); };
  $('modal-next').onclick = function () { openGalleryAt(galleryIndex + 1).catch(function (e) { _homey.alert(String(e)); }); };
  document.addEventListener('keydown', function (e) {
    if (!$('modal').classList.contains('open')) return;
    if (e.key === 'ArrowLeft') openGalleryAt(galleryIndex - 1).catch(function (er) { _homey.alert(String(er)); });
    else if (e.key === 'ArrowRight') openGalleryAt(galleryIndex + 1).catch(function (er) { _homey.alert(String(er)); });
    else if (e.key === 'Escape') closeModal();
  });

  loadOverview().catch(function (e) { _homey.alert(String(e)); });
  _homey.ready();
}
window.onHomeyReady = onHomeyReady;
