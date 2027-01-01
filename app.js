(function () {
  'use strict';

  const THEME_KEY = 'nyalur_theme';
  const HISTORY_KEY = 'nyalur_history_v2';
  const RELAY_KEY = 'nyalur_use_relay';
  const PEER_PREFIX = 'nyalur-p2p-v2-';
  const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const CHUNK_SIZE = 64 * 1024;
  const MAX_BUFFER_BYTES = 2 * 1024 * 1024;
  const LOW_BUFFER_BYTES = 1024 * 1024;
  const MAX_QUEUE_CHUNKS = 64;
  const MAX_PREVIEW_BYTES = 8 * 1024 * 1024;
  const LARGE_MEMORY_WARN_BYTES = 1.5 * 1024 * 1024 * 1024;
  const RELAY_WARN_BYTES = 400 * 1024 * 1024;
  const MAX_HISTORY_ITEMS = 30;
  const CONNECT_TIMEOUT_MS = 30000;

  // 3 pencari jalur Google — sama persis dengan versi lama (tanpa kuota)
  const DIRECT_ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' }
  ];

  // Jembatan cadangan Metered (hanya dipakai saat sakelar Jembatan dinyalakan)
  const RELAY_ICE_SERVERS = [
    { urls: 'stun:stun.relay.metered.ca:80' },
    {
      urls: 'turn:global.relay.metered.ca:80',
      username: 'e328324004ff62bbc486a691',
      credential: 'KUvthMhuW9QlQDdl'
    },
    {
      urls: 'turn:global.relay.metered.ca:80?transport=tcp',
      username: 'e328324004ff62bbc486a691',
      credential: 'KUvthMhuW9QlQDdl'
    },
    {
      urls: 'turn:global.relay.metered.ca:443',
      username: 'e328324004ff62bbc486a691',
      credential: 'KUvthMhuW9QlQDdl'
    },
    {
      urls: 'turns:global.relay.metered.ca:443?transport=tcp',
      username: 'e328324004ff62bbc486a691',
      credential: 'KUvthMhuW9QlQDdl'
    }
  ];

  const SUN_SVG =
    '<svg viewBox="0 0 24 24" class="icon-sm" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<circle cx="12" cy="12" r="4"></circle>' +
    '<path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"></path>' +
    '</svg>';

  const MOON_SVG =
    '<svg viewBox="0 0 24 24" class="icon-sm" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>' +
    '</svg>';

  function readRelayPreference() {
    try {
      return localStorage.getItem(RELAY_KEY) === '1';
    } catch (e) {
      return false;
    }
  }

  function supportsDirectoryPicker() {
    return typeof window.showDirectoryPicker === 'function';
  }

  const state = {
    view: 'home',
    theme: document.documentElement.getAttribute('data-theme') || 'dark',
    useRelay: readRelayPreference(),
    connectionRoute: 'idle',
    routeCheckTimer: null,
    saveDirHandle: null,
    peer: null,
    conn: null,
    heartbeatTimer: null,
    connectTimer: null,
    reconnectTimer: null,
    reconnectCount: 0,
    roomCode: '',
    retryAttempts: 0,
    recvStage: 'idle',
    selectedFiles: [],
    isSending: false,
    cancelSend: false,
    ackWaiter: null,
    receivedFiles: [],
    isReceiving: false,
    incomingBatch: null,
    incomingFile: null,
    incomingQueue: Promise.resolve(),
    isZipping: false,
    installPrompt: null,
    scannerStream: null,
    scannerRaf: null,
    confirmCallback: null,
    wakeLock: null
  };

  const $ = (id) => document.getElementById(id);

  const el = {
    metaTheme: $('meta-theme-color'),
    btnBrandHome: $('btn-brand-home'),
    btnInstall: $('btn-install'),
    btnThemeToggle: $('btn-theme-toggle'),
    themeIconWrap: $('theme-icon-wrap'),
    themeLabel: $('theme-label'),

    viewHome: $('view-home'),
    viewSend: $('view-send'),
    viewReceive: $('view-receive'),
    btnGoSend: $('btn-go-send'),
    btnGoReceive: $('btn-go-receive'),
    historyList: $('history-list'),
    btnClearHistory: $('btn-clear-history'),

    btnSendBack: $('btn-send-back'),
    sendRouteLabel: $('send-route-label'),
    btnSendRelayToggle: $('btn-send-relay-toggle'),
    sendDropzone: $('send-dropzone'),
    sendFileInput: $('send-file-input'),
    btnPickFiles: $('btn-pick-files'),
    sendFileSummary: $('send-file-summary'),
    sendFileCount: $('send-file-count'),
    sendFileTotal: $('send-file-total'),
    btnClearSelected: $('btn-clear-selected'),
    sendFileList: $('send-file-list'),
    sendRoomCode: $('send-room-code'),
    btnCopyCode: $('btn-copy-code'),
    btnCopyLink: $('btn-copy-link'),
    btnNewRoom: $('btn-new-room'),
    sendQrBox: $('send-qr-box'),
    sendStatusPill: $('send-status-pill'),
    sendStatusText: $('send-status-text'),
    btnSendRetry: $('btn-send-retry'),
    btnStartSend: $('btn-start-send'),
    btnCancelSend: $('btn-cancel-send'),
    sendProgressCard: $('send-progress-card'),
    sendProgressLabel: $('send-progress-label'),
    sendProgressPercent: $('send-progress-percent'),
    sendProgressBar: $('send-progress-bar'),
    sendProgressDetail: $('send-progress-detail'),

    btnRecvBack: $('btn-recv-back'),
    recvRouteLabel: $('recv-route-label'),
    btnRecvRelayToggle: $('btn-recv-relay-toggle'),
    recvFolderBar: $('recv-folder-bar'),
    recvFolderLabel: $('recv-folder-label'),
    btnPickFolder: $('btn-pick-folder'),
    btnClearFolder: $('btn-clear-folder'),
    recvConnectCard: $('recv-connect-card'),
    recvCodeInput: $('recv-code-input'),
    btnRecvConnect: $('btn-recv-connect'),
    btnOpenScanner: $('btn-open-scanner'),
    recvStatusPill: $('recv-status-pill'),
    recvStatusText: $('recv-status-text'),
    btnRecvDisconnect: $('btn-recv-disconnect'),
    recvProgressCard: $('recv-progress-card'),
    recvProgressLabel: $('recv-progress-label'),
    recvProgressPercent: $('recv-progress-percent'),
    recvProgressBar: $('recv-progress-bar'),
    recvProgressDetail: $('recv-progress-detail'),
    recvCompleteCard: $('recv-complete-card'),
    recvSummaryTitle: $('recv-summary-title'),
    recvSummaryMeta: $('recv-summary-meta'),
    btnDownloadAll: $('btn-download-all'),
    recvDownloadHint: $('recv-download-hint'),
    btnClearReceived: $('btn-clear-received'),
    recvFileList: $('recv-file-list'),

    modalScanner: $('modal-scanner'),
    btnCloseScanner: $('btn-close-scanner'),
    scannerVideo: $('scanner-video'),
    scannerCanvas: $('scanner-canvas'),
    scannerStatus: $('scanner-status'),
    btnScanImage: $('btn-scan-image'),
    scannerFileInput: $('scanner-file-input'),

    modalConfirm: $('modal-confirm'),
    confirmTitle: $('confirm-title'),
    confirmMessage: $('confirm-message'),
    btnConfirmCancel: $('btn-confirm-cancel'),
    btnConfirmOk: $('btn-confirm-ok'),

    toastContainer: $('toast-container')
  };

  /* ========== Utilitas Umum ========== */

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    const num = Number(bytes) || 0;
    if (num < 1024) return num + ' B';
    if (num < 1024 * 1024) return (num / 1024).toFixed(1) + ' KB';
    if (num < 1024 * 1024 * 1024) return (num / (1024 * 1024)).toFixed(2) + ' MB';
    return (num / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  }

  function formatDateTime(ts) {
    try {
      return new Intl.DateTimeFormat('id-ID', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
      }).format(new Date(ts));
    } catch (e) {
      return new Date(ts).toLocaleString();
    }
  }

  function formatRoomCode(code) {
    if (!code) return '--- ---';
    return code.length === 6 ? code.slice(0, 3) + '-' + code.slice(3) : code;
  }

  function cleanCode(text) {
    return String(text || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 6);
  }

  function extractRoomCode(raw) {
    const text = String(raw || '').trim();
    if (!text) return '';
    try {
      if (text.includes('room=')) {
        const parsed = new URL(text);
        const param = parsed.searchParams.get('room');
        if (param) return cleanCode(param);
      }
    } catch (e) {
      const match = text.match(/[?&]room=([A-Za-z0-9-]+)/i);
      if (match) return cleanCode(match[1]);
    }
    return cleanCode(text);
  }

  function generateRoomCode() {
    let out = '';
    const random = new Uint8Array(6);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(random);
      for (let i = 0; i < 6; i++) {
        out += ROOM_CHARS[random[i] % ROOM_CHARS.length];
      }
    } else {
      for (let i = 0; i < 6; i++) {
        out += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
      }
    }
    return out;
  }

  function buildShareLink(code) {
    const base = window.location.origin + window.location.pathname;
    return base + '?room=' + encodeURIComponent(code);
  }

  function sanitizeFilename(name) {
    const cleaned = String(name || 'file')
      .replace(/[/\\:*?"<>|\x00-\x1f]/g, '_')
      .trim();
    return cleaned || 'file';
  }

  function uniqueFileName(name, usedSet) {
    const safe = sanitizeFilename(name);
    const key = safe.toLowerCase();
    if (!usedSet.has(key)) {
      usedSet.add(key);
      return safe;
    }
    const dot = safe.lastIndexOf('.');
    const base = dot > 0 ? safe.slice(0, dot) : safe;
    const ext = dot > 0 ? safe.slice(dot) : '';
    let counter = 2;
    while (true) {
      const candidate = base + ' (' + counter + ')' + ext;
      if (!usedSet.has(candidate.toLowerCase())) {
        usedSet.add(candidate.toLowerCase());
        return candidate;
      }
      counter++;
    }
  }

  function getFileBadge(name, mime) {
    const m = String(mime || '').toLowerCase();
    const ext = String(name || '').split('.').pop().toLowerCase();
    if (m.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic'].includes(ext)) return 'IMG';
    if (m.startsWith('video/') || ['mp4', 'mov', 'mkv', 'webm', 'avi'].includes(ext)) return 'VID';
    if (m.startsWith('audio/') || ['mp3', 'wav', 'm4a', 'ogg', 'flac'].includes(ext)) return 'AUD';
    if (ext === 'pdf' || m === 'application/pdf') return 'PDF';
    if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return 'ZIP';
    if (['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv'].includes(ext)) return 'DOC';
    if (ext === 'apk') return 'APK';
    return 'FILE';
  }

  function showToast(message, type) {
    const node = document.createElement('div');
    node.className = 'toast' + (type ? ' ' + type : '');
    node.textContent = message;
    el.toastContainer.appendChild(node);
    setTimeout(() => {
      node.remove();
    }, 3600);
  }

  function openConfirm(title, message, okLabel, onConfirm) {
    el.confirmTitle.textContent = title;
    el.confirmMessage.textContent = message;
    el.btnConfirmOk.textContent = okLabel || 'Lanjutkan';
    state.confirmCallback = onConfirm;
    el.modalConfirm.hidden = false;
  }

  function closeConfirm() {
    el.modalConfirm.hidden = true;
    state.confirmCallback = null;
  }

  async function copyText(text, successMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg, 'success');
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        showToast(successMsg, 'success');
      } catch (err) {
        showToast('Tidak bisa menyalin otomatis. Salin secara manual.', 'error');
      }
      ta.remove();
    }
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = sanitizeFilename(filename);
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 60000);
  }

  function makeZipName() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return (
      'Nyalur-' +
      d.getFullYear() +
      pad(d.getMonth() + 1) +
      pad(d.getDate()) +
      '-' +
      pad(d.getHours()) +
      pad(d.getMinutes()) +
      '.zip'
    );
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /* ========== Pengaturan Jembatan & Deteksi Jalur ========== */

  function getPeerConfig() {
    return {
      debug: 0,
      config: {
        iceServers: state.useRelay
          ? DIRECT_ICE_SERVERS.concat(RELAY_ICE_SERVERS)
          : DIRECT_ICE_SERVERS
      }
    };
  }

  function renderRelayUi() {
    const toggleText = state.useRelay ? 'Jembatan: Nyala' : 'Jembatan: Mati';
    if (el.btnSendRelayToggle) el.btnSendRelayToggle.textContent = toggleText;
    if (el.btnRecvRelayToggle) el.btnRecvRelayToggle.textContent = toggleText;

    let labelText = state.useRelay
      ? 'Mode: Boleh pakai jembatan (kuota 500 MB)'
      : 'Mode: Jalur langsung saja (tanpa kuota)';

    if (state.conn && state.conn.open) {
      if (state.connectionRoute === 'direct') {
        labelText = 'Jalur Langsung · Tanpa Kuota';
      } else if (state.connectionRoute === 'relay') {
        labelText = 'Lewat Jembatan · Pakai Kuota (maks 500 MB)';
      } else {
        labelText = 'Terhubung · Mengecek jalur...';
      }
    }

    if (el.sendRouteLabel) el.sendRouteLabel.textContent = labelText;
    if (el.recvRouteLabel) el.recvRouteLabel.textContent = labelText;
  }

  async function detectConnectionRoute(conn) {
    const pc = conn && conn.peerConnection;
    if (!pc || typeof pc.getStats !== 'function') return 'unknown';
    try {
      const stats = await pc.getStats();
      let activePair = null;
      stats.forEach((report) => {
        if (report.type === 'transport' && report.selectedCandidatePairId) {
          const pair = stats.get(report.selectedCandidatePairId);
          if (pair) activePair = pair;
        }
      });
      if (!activePair) {
        stats.forEach((report) => {
          if (
            report.type === 'candidate-pair' &&
            report.state === 'succeeded' &&
            (report.nominated || !activePair)
          ) {
            activePair = report;
          }
        });
      }
      if (!activePair) return 'unknown';
      const local = stats.get(activePair.localCandidateId);
      const remote = stats.get(activePair.remoteCandidateId);
      const lType = local && local.candidateType ? local.candidateType : '';
      const rType = remote && remote.candidateType ? remote.candidateType : '';
      if (lType === 'relay' || rType === 'relay') return 'relay';
      if (lType || rType) return 'direct';
      return 'unknown';
    } catch (e) {
      return 'unknown';
    }
  }

  function scheduleRouteCheck(conn) {
    if (state.routeCheckTimer) clearTimeout(state.routeCheckTimer);
    state.connectionRoute = 'unknown';
    renderRelayUi();

    const check = async () => {
      if (state.conn !== conn || !conn.open) return;
      const route = await detectConnectionRoute(conn);
      if (state.conn !== conn || !conn.open) return;
      state.connectionRoute = route;
      renderRelayUi();
      if (route === 'relay') {
        showToast('Terhubung lewat jembatan (memakai kuota 500 MB/bln).', '');
      }
    };

    check();
    state.routeCheckTimer = setTimeout(check, 1200);
  }

  function toggleRelayMode() {
    if (state.isSending || state.isReceiving) {
      showToast('Selesaikan atau batalkan proses terlebih dahulu.', 'error');
      return;
    }
    state.useRelay = !state.useRelay;
    try {
      localStorage.setItem(RELAY_KEY, state.useRelay ? '1' : '0');
    } catch (e) {}
    renderRelayUi();

    if (state.view === 'send') {
      if (state.conn && state.conn.open) {
        showToast(
          state.useRelay
            ? 'Jembatan dinyalakan. Ruang dibuka ulang agar perubahan berlaku.'
            : 'Jembatan dimatikan. Ruang dibuka ulang (jalur langsung saja).',
          ''
        );
      } else {
        showToast(
          state.useRelay
            ? 'Jembatan cadangan diaktifkan (khusus file kecil, kuota 500 MB/bln).'
            : 'Jembatan dimatikan (jalur langsung saja, tanpa kuota).',
          'success'
        );
      }
      startSenderPeer();
    } else if (state.view === 'receive') {
      if (state.conn && state.conn.open) {
        showToast('Mode diubah. Putuskan lalu hubungkan ulang untuk memakai mode baru.', '');
      } else {
        showToast(
          state.useRelay
            ? 'Jembatan cadangan diaktifkan (kuota 500 MB/bln).'
            : 'Jembatan dimatikan (jalur langsung saja, tanpa kuota).',
          'success'
        );
      }
    }
  }

  /* ========== Folder Simpan Langsung (Laptop) ========== */

  function renderFolderUi() {
    if (!el.recvFolderBar) return;
    if (!supportsDirectoryPicker()) {
      el.recvFolderBar.hidden = true;
      return;
    }
    el.recvFolderBar.hidden = false;
    if (state.saveDirHandle) {
      el.recvFolderLabel.textContent = 'Simpan langsung ke: ' + state.saveDirHandle.name;
      el.btnPickFolder.textContent = 'Ganti Folder';
      el.btnClearFolder.hidden = false;
    } else {
      el.recvFolderLabel.textContent = 'File besar (6–8 GB)? Simpan langsung ke folder';
      el.btnPickFolder.textContent = 'Pilih Folder';
      el.btnClearFolder.hidden = true;
    }
  }

  async function chooseSaveFolder() {
    if (!supportsDirectoryPicker()) return;
    if (state.isReceiving) {
      showToast('Tunggu proses terima selesai sebelum mengganti folder.', 'error');
      return;
    }
    try {
      const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      state.saveDirHandle = handle;
      renderFolderUi();
      showToast('File masuk akan langsung disimpan ke "' + handle.name + '".', 'success');
    } catch (e) {
      if (e && e.name !== 'AbortError') {
        showToast('Folder tidak dapat dipilih.', 'error');
      }
    }
  }

  function clearSaveFolder() {
    if (state.isReceiving) {
      showToast('Tunggu proses terima selesai sebelum melepas folder.', 'error');
      return;
    }
    state.saveDirHandle = null;
    renderFolderUi();
    showToast('Kembali menyimpan sementara di browser.', '');
  }

  /* ========== Penahan Layar Tetap Menyala ========== */

  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator && !state.wakeLock && document.visibilityState === 'visible') {
        const lock = await navigator.wakeLock.request('screen');
        state.wakeLock = lock;
        lock.addEventListener('release', () => {
          if (state.wakeLock === lock) state.wakeLock = null;
        });
      }
    } catch (e) {}
  }

  function releaseWakeLock() {
    if (state.wakeLock) {
      try {
        state.wakeLock.release();
      } catch (e) {}
      state.wakeLock = null;
    }
  }

  /* ========== Tema ========== */

  function applyTheme(theme) {
    const target = theme === 'light' ? 'light' : 'dark';
    state.theme = target;
    document.documentElement.setAttribute('data-theme', target);
    if (el.metaTheme) {
      el.metaTheme.setAttribute('content', target === 'light' ? '#F6F7F9' : '#1B1718');
    }
    el.themeIconWrap.innerHTML = target === 'dark' ? SUN_SVG : MOON_SVG;
    el.themeLabel.textContent = target === 'dark' ? 'Terang' : 'Gelap';
    try {
      localStorage.setItem(THEME_KEY, target);
    } catch (e) {}
  }

  /* ========== Riwayat Lokal ========== */

  function readHistory() {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }

  function saveHistory(entry) {
    const list = readHistory();
    list.unshift(entry);
    const trimmed = list.slice(0, MAX_HISTORY_ITEMS);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(trimmed));
    } catch (e) {}
    renderHistory();
  }

  function renderHistory() {
    const list = readHistory();
    el.btnClearHistory.hidden = list.length === 0;
    if (list.length === 0) {
      el.historyList.innerHTML = '<div class="history-empty">Belum ada riwayat transfer di perangkat ini.</div>';
      return;
    }
    el.historyList.innerHTML = list
      .map((item) => {
        const isSend = item.direction === 'send';
        const title = item.count === 1 ? item.sampleName : item.count + ' file (' + item.sampleName + ', dll.)';
        return (
          '<div class="history-item">' +
            '<span class="history-badge ' + (isSend ? 'send' : 'receive') + '">' +
              (isSend ? 'Kirim' : 'Terima') +
            '</span>' +
            '<div class="history-body">' +
              '<div class="history-name">' + escapeHtml(title) + '</div>' +
              '<div class="history-meta">' +
                escapeHtml(formatBytes(item.totalBytes)) +
                ' · Kode ' + escapeHtml(formatRoomCode(item.room)) +
                ' · ' + escapeHtml(formatDateTime(item.timestamp)) +
              '</div>' +
            '</div>' +
          '</div>'
        );
      })
      .join('');
  }

  /* ========== Navigasi ========== */

  function switchView(name) {
    state.view = name;
    el.viewHome.classList.toggle('is-active', name === 'home');
    el.viewSend.classList.toggle('is-active', name === 'send');
    el.viewReceive.classList.toggle('is-active', name === 'receive');
    if (name === 'home') {
      releaseWakeLock();
    } else {
      requestWakeLock();
    }
    renderRelayUi();
    renderFolderUi();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function hasUndownloadedFiles() {
    return state.receivedFiles.some((f) => !f.savedToDisk && !f.downloaded);
  }

  function leaveCurrentView(targetView) {
    if (state.view === 'send' && state.isSending) {
      openConfirm(
        'Batalkan Pengiriman?',
        'Pengiriman file sedang berjalan. Jika keluar sekarang, proses akan terhenti.',
        'Ya, Keluar',
        () => {
          state.cancelSend = true;
          destroyPeer();
          resetSendUi();
          switchView(targetView);
        }
      );
      return;
    }
    if (state.view === 'receive' && (state.isReceiving || hasUndownloadedFiles())) {
      const msg = state.isReceiving
        ? 'File masih dalam proses diterima. Tetap keluar?'
        : 'Ada file yang belum Anda unduh. Jika keluar sekarang, daftar file akan hilang.';
      openConfirm('Keluar dari Halaman Terima?', msg, 'Ya, Keluar', () => {
        destroyPeer();
        clearReceivedFiles();
        resetReceiveUi();
        switchView(targetView);
      });
      return;
    }
    if (state.view !== targetView) {
      destroyPeer();
      if (state.view === 'send') resetSendUi();
      if (state.view === 'receive') {
        clearReceivedFiles();
        resetReceiveUi();
      }
      switchView(targetView);
    }
  }

  /* ========== Manajemen Koneksi P2P ========== */

  function abortActiveWritable() {
    if (state.incomingFile && state.incomingFile.writable) {
      const w = state.incomingFile.writable;
      state.incomingFile.writable = null;
      try {
        w.abort().catch(() => {});
      } catch (e) {}
    }
  }

  function clearTimers() {
    if (state.heartbeatTimer) {
      clearInterval(state.heartbeatTimer);
      state.heartbeatTimer = null;
    }
    if (state.connectTimer) {
      clearTimeout(state.connectTimer);
      state.connectTimer = null;
    }
    if (state.reconnectTimer) {
      clearTimeout(state.reconnectTimer);
      state.reconnectTimer = null;
    }
    if (state.routeCheckTimer) {
      clearTimeout(state.routeCheckTimer);
      state.routeCheckTimer = null;
    }
  }

  function destroyPeer() {
    clearTimers();
    abortActiveWritable();
    state.cancelSend = true;
    state.recvStage = 'idle';
    state.connectionRoute = 'idle';
    state.reconnectCount = 0;
    if (state.ackWaiter) {
      state.ackWaiter.reject(new Error('Koneksi ditutup'));
      state.ackWaiter = null;
    }
    if (state.conn) {
      try {
        state.conn.close();
      } catch (e) {}
      state.conn = null;
    }
    if (state.peer) {
      try {
        state.peer.destroy();
      } catch (e) {}
      state.peer = null;
    }
    state.isSending = false;
    state.isReceiving = false;
    state.incomingBatch = null;
    state.incomingFile = null;
    state.incomingQueue = Promise.resolve();
    renderRelayUi();
  }

  function startHeartbeat(conn) {
    if (state.heartbeatTimer) clearInterval(state.heartbeatTimer);
    state.heartbeatTimer = setInterval(() => {
      if (conn && conn.open) {
        try {
          conn.send(JSON.stringify({ type: 'ping' }));
        } catch (e) {}
      }
    }, 15000);
  }

  function sendJson(obj) {
    if (!state.conn || !state.conn.open) {
      throw new Error('Koneksi terputus.');
    }
    state.conn.send(JSON.stringify(obj));
  }

  function attachIceWatcher(conn, role) {
    if (!conn || conn.__nyalurIceWatched) return;
    const pc = conn.peerConnection;
    if (!pc) {
      setTimeout(() => {
        if (state.conn === conn && !conn.__nyalurIceWatched) {
          attachIceWatcher(conn, role);
        }
      }, 150);
      return;
    }
    conn.__nyalurIceWatched = true;

    const handleState = () => {
      if (state.conn !== conn) return;
      const iceState = pc.iceConnectionState;
      const connState = pc.connectionState;

      if (role === 'receiver') {
        if (iceState === 'checking' && !conn.open) {
          state.recvStage = 'ice';
          setRecvStatus('waiting', 'Membuka jalur antar perangkat...', true);
        } else if ((iceState === 'failed' || connState === 'failed') && !conn.open) {
          const usedRelay = state.useRelay;
          destroyPeer();
          el.btnRecvConnect.disabled = false;
          el.btnRecvConnect.textContent = 'Hubungkan';
          setRecvStatus(
            'error',
            usedRelay
              ? 'Sambungan gagal menembus jaringan. Coba tunggu sebentar lalu tekan Hubungkan lagi.'
              : 'Jalur langsung terhalang jaringan. Cek Wi-Fi/hotspot, atau nyalakan Jembatan hanya untuk file kecil.',
            false
          );
        }
      } else if (role === 'sender') {
        if (iceState === 'checking' && !conn.open) {
          setSendStatus('busy', 'Penerima sedang menyambung...', false);
        } else if ((iceState === 'failed' || connState === 'failed') && !conn.open) {
          state.conn = null;
          state.connectionRoute = 'idle';
          renderRelayUi();
          setSendStatus('waiting', 'Penerima gagal terhubung. Menunggu percobaan ulang...', false);
          updateSendButtonState();
        }
      }
    };

    pc.addEventListener('iceconnectionstatechange', handleState);
    pc.addEventListener('connectionstatechange', handleState);
    handleState();
  }

  /* ========== Mode KIRIM ========== */

  function setSendStatus(mode, text, showRetry) {
    el.sendStatusPill.dataset.state = mode;
    el.sendStatusText.textContent = text;
    el.btnSendRetry.hidden = !showRetry;
  }

  function renderQrCode(code) {
    el.sendQrBox.innerHTML = '';
    if (typeof window.QRCode === 'undefined') {
      el.sendQrBox.innerHTML = '<div class="qr-fallback">QR belum termuat. Gunakan kode atau tautan.</div>';
      return;
    }
    try {
      new window.QRCode(el.sendQrBox, {
        text: buildShareLink(code),
        width: 140,
        height: 140,
        colorDark: '#111111',
        colorLight: '#FFFFFF',
        correctLevel: window.QRCode.CorrectLevel.M
      });
    } catch (e) {
      el.sendQrBox.innerHTML = '<div class="qr-fallback">QR gagal dibuat.</div>';
    }
  }

  function resetSendUi() {
    el.sendProgressCard.hidden = true;
    el.btnCancelSend.hidden = true;
    el.btnStartSend.hidden = false;
    updateSendButtonState();
  }

  function openSendMode() {
    destroyPeer();
    switchView('send');
    state.retryAttempts = 0;
    state.roomCode = generateRoomCode();
    el.sendRoomCode.textContent = formatRoomCode(state.roomCode);
    renderQrCode(state.roomCode);
    renderSelectedFiles();
    resetSendUi();
    startSenderPeer();
  }

  function startSenderPeer() {
    if (typeof window.Peer === 'undefined') {
      setSendStatus('error', 'Layanan penghubung belum termuat. Periksa internet Anda.', true);
      return;
    }

    clearTimers();
    state.reconnectCount = 0;
    state.connectionRoute = 'idle';
    if (state.peer) {
      try {
        state.peer.destroy();
      } catch (e) {}
      state.peer = null;
    }
    state.conn = null;
    renderRelayUi();
    updateSendButtonState();
    setSendStatus('waiting', 'Menyiapkan ruang...', false);

    const peerId = PEER_PREFIX + state.roomCode.toLowerCase();
    let peer = null;
    try {
      peer = new window.Peer(peerId, getPeerConfig());
    } catch (e) {
      setSendStatus('error', 'Gagal menyiapkan ruang. Tekan Coba Lagi.', true);
      return;
    }
    state.peer = peer;

    peer.on('open', () => {
      if (state.peer !== peer) return;
      state.retryAttempts = 0;
      state.reconnectCount = 0;
      if (state.conn && state.conn.open) {
        setSendStatus('connected', 'Penerima terhubung', false);
      } else {
        setSendStatus('waiting', 'Menunggu penerima bergabung...', false);
      }
    });

    peer.on('disconnected', () => {
      if (state.peer !== peer || peer.destroyed) return;
      if (state.conn && state.conn.open) return;
      if (state.reconnectCount < 5) {
        state.reconnectCount++;
        setSendStatus('waiting', 'Menyambung ulang ke layanan...', false);
        if (state.reconnectTimer) clearTimeout(state.reconnectTimer);
        state.reconnectTimer = setTimeout(() => {
          if (state.peer === peer && peer.disconnected && !peer.destroyed) {
            try {
              peer.reconnect();
            } catch (e) {}
          }
        }, 1500);
      } else {
        setSendStatus('error', 'Koneksi terputus dari layanan. Tekan Coba Lagi.', true);
      }
    });

    peer.on('connection', (conn) => {
      if (state.peer !== peer) return;
      if (state.conn && state.conn !== conn) {
        try {
          state.conn.close();
        } catch (e) {}
      }
      state.conn = conn;
      state.cancelSend = false;
      setSendStatus('busy', 'Penerima mencoba bergabung...', false);
      attachIceWatcher(conn, 'sender');

      conn.on('open', () => {
        if (state.conn !== conn) return;
        startHeartbeat(conn);
        scheduleRouteCheck(conn);
        setSendStatus('connected', 'Penerima terhubung', false);
        updateSendButtonState();
        showToast('Perangkat penerima terhubung!', 'success');
      });

      conn.on('data', (raw) => {
        if (typeof raw !== 'string') return;
        let msg = null;
        try {
          msg = JSON.parse(raw);
        } catch (e) {
          return;
        }
        if (msg.type === 'ping') {
          try {
            conn.send(JSON.stringify({ type: 'pong' }));
          } catch (e) {}
        } else if (msg.type === 'file-ack' && state.ackWaiter) {
          if (msg.batchId === state.ackWaiter.batchId && msg.index === state.ackWaiter.index) {
            const w = state.ackWaiter;
            state.ackWaiter = null;
            w.resolve();
          }
        }
      });

      conn.on('close', () => {
        if (state.conn !== conn) return;
        state.conn = null;
        state.connectionRoute = 'idle';
        clearTimers();
        renderRelayUi();
        if (state.ackWaiter) {
          state.ackWaiter.reject(new Error('Penerima terputus.'));
          state.ackWaiter = null;
        }
        state.isSending = false;
        el.btnCancelSend.hidden = true;
        el.btnStartSend.hidden = false;
        setSendStatus('waiting', 'Penerima terputus. Menunggu sambung ulang...', false);
        updateSendButtonState();
      });

      conn.on('error', () => {
        setSendStatus('error', 'Sambungan bermasalah. Tekan Coba Lagi.', true);
      });
    });

    peer.on('error', (err) => {
      if (state.peer !== peer) return;
      if (err && err.type === 'unavailable-id' && state.retryAttempts < 3) {
        state.retryAttempts++;
        state.roomCode = generateRoomCode();
        el.sendRoomCode.textContent = formatRoomCode(state.roomCode);
        renderQrCode(state.roomCode);
        startSenderPeer();
        return;
      }
      setSendStatus('error', 'Gagal membuka ruang. Periksa koneksi internet.', true);
    });
  }

  function addSelectedFiles(fileList) {
    const incoming = Array.from(fileList || []);
    let added = 0;
    incoming.forEach((file) => {
      const exists = state.selectedFiles.some(
        (item) =>
          item.file.name === file.name &&
          item.file.size === file.size &&
          item.file.lastModified === file.lastModified
      );
      if (!exists) {
        state.selectedFiles.push({
          id: 'f_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
          file,
          status: 'pending'
        });
        added++;
      }
    });
    if (added > 0) {
      renderSelectedFiles();
      updateSendButtonState();
    }
  }

  function renderSelectedFiles() {
    const items = state.selectedFiles;
    const totalBytes = items.reduce((acc, item) => acc + item.file.size, 0);
    el.sendFileSummary.hidden = items.length === 0;
    el.sendFileCount.textContent = items.length + ' file';
    el.sendFileTotal.textContent = formatBytes(totalBytes);

    if (items.length === 0) {
      el.sendFileList.innerHTML = '';
      return;
    }

    el.sendFileList.innerHTML = items
      .map((item, idx) => {
        const badge = getFileBadge(item.file.name, item.file.type);
        const statusHtml =
          item.status === 'sent'
            ? '<span class="file-status">Terkirim</span>'
            : item.status === 'sending'
            ? '<span class="file-status pending">Mengirim...</span>'
            : '<button type="button" class="file-remove" data-remove-idx="' + idx + '" aria-label="Hapus file">' +
                '<svg viewBox="0 0 24 24" class="icon-sm" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
                '<path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg></button>';
        return (
          '<div class="file-item">' +
            '<div class="file-thumb">' + escapeHtml(badge) + '</div>' +
            '<div class="file-meta">' +
              '<div class="file-name">' + escapeHtml(item.file.name) + '</div>' +
              '<div class="file-sub">' + escapeHtml(formatBytes(item.file.size)) + '</div>' +
            '</div>' +
            statusHtml +
          '</div>'
        );
      })
      .join('');
  }

  function updateSendButtonState() {
    const connected = Boolean(state.conn && state.conn.open);
    const hasFiles = state.selectedFiles.length > 0;
    el.btnStartSend.disabled = !connected || !hasFiles || state.isSending;
    if (!connected && hasFiles) {
      el.btnStartSend.textContent = 'Menunggu Penerima Terhubung...';
    } else if (hasFiles) {
      el.btnStartSend.textContent = 'Kirim Sekarang (' + state.selectedFiles.length + ' File)';
    } else {
      el.btnStartSend.textContent = 'Pilih File Terlebih Dahulu';
    }
  }

  async function waitForBufferDrain(conn) {
    const dc = conn && conn.dataChannel;
    while (
      (dc && dc.bufferedAmount > MAX_BUFFER_BYTES) ||
      (conn && typeof conn.bufferSize === 'number' && conn.bufferSize > MAX_QUEUE_CHUNKS)
    ) {
      if (state.cancelSend || !conn.open) throw new Error('Pengiriman dibatalkan.');
      await delay(5);
      if (
        (!dc || dc.bufferedAmount <= LOW_BUFFER_BYTES) &&
        (typeof conn.bufferSize !== 'number' || conn.bufferSize <= MAX_QUEUE_CHUNKS / 2)
      ) {
        break;
      }
    }
  }

  function waitForAck(batchId, index) {
    return new Promise((resolve, reject) => {
      state.ackWaiter = { batchId, index, resolve, reject };
    });
  }

  async function requestSendBatch() {
    if (!state.conn || !state.conn.open || state.selectedFiles.length === 0 || state.isSending) return;
    const totalBytes = state.selectedFiles.reduce((acc, item) => acc + item.file.size, 0);

    if (state.connectionRoute === 'relay' && totalBytes >= RELAY_WARN_BYTES) {
      openConfirm(
        'Ukuran Melebihi Kuota Jembatan',
        'Koneksi sedang lewat Jembatan Cadangan (kuota gratis 500 MB/bulan). File sebesar ' +
          formatBytes(totalBytes) +
          ' kemungkinan terhenti sebelum selesai. Tetap kirim?',
        'Tetap Kirim',
        () => {
          startSendingBatch();
        }
      );
      return;
    }

    startSendingBatch();
  }

  async function startSendingBatch() {
    if (!state.conn || !state.conn.open || state.selectedFiles.length === 0 || state.isSending) return;

    state.isSending = true;
    state.cancelSend = false;
    el.btnStartSend.hidden = true;
    el.btnCancelSend.hidden = false;
    el.sendProgressCard.hidden = false;
    setSendStatus('busy', 'Mengirim file...', false);

    const filesToSend = state.selectedFiles.map((item) => {
      item.status = 'pending';
      return item;
    });
    renderSelectedFiles();

    const batchId = 'b_' + Date.now();
    const totalBytes = filesToSend.reduce((acc, item) => acc + item.file.size, 0);
    const startedAt = Date.now();
    let totalSent = 0;
    let lastPaint = 0;

    const paintProgress = (label, force) => {
      const now = Date.now();
      if (!force && now - lastPaint < 90) return;
      lastPaint = now;
      const pct = totalBytes > 0 ? Math.min(100, Math.round((totalSent / totalBytes) * 100)) : 100;
      const elapsedSec = Math.max(0.2, (now - startedAt) / 1000);
      const speed = totalSent / elapsedSec;
      el.sendProgressLabel.textContent = label;
      el.sendProgressPercent.textContent = pct + '%';
      el.sendProgressBar.style.width = pct + '%';
      el.sendProgressDetail.textContent =
        formatBytes(totalSent) + ' / ' + formatBytes(totalBytes) + ' · ' + formatBytes(speed) + '/dtk';
    };

    try {
      sendJson({
        type: 'batch-start',
        batchId,
        totalFiles: filesToSend.length,
        totalBytes
      });

      for (let i = 0; i < filesToSend.length; i++) {
        if (state.cancelSend) throw new Error('Pengiriman dibatalkan.');
        const item = filesToSend[i];
        const file = item.file;
        item.status = 'sending';
        renderSelectedFiles();
        paintProgress('Mengirim: ' + file.name, true);

        sendJson({
          type: 'file-start',
          batchId,
          index: i,
          id: item.id,
          name: file.name,
          size: file.size,
          mime: file.type || 'application/octet-stream'
        });

        let offset = 0;
        while (offset < file.size) {
          if (state.cancelSend || !state.conn || !state.conn.open) {
            throw new Error('Pengiriman dibatalkan.');
          }
          await waitForBufferDrain(state.conn);
          const sliceEnd = Math.min(offset + CHUNK_SIZE, file.size);
          const chunk = await file.slice(offset, sliceEnd).arrayBuffer();
          state.conn.send(chunk);
          offset = sliceEnd;
          totalSent += chunk.byteLength;
          paintProgress('Mengirim: ' + file.name, false);
        }

        const ackPromise = waitForAck(batchId, i);
        sendJson({
          type: 'file-end',
          batchId,
          index: i,
          id: item.id,
          size: file.size
        });
        await ackPromise;

        item.status = 'sent';
        renderSelectedFiles();
      }

      sendJson({ type: 'batch-end', batchId });
      paintProgress('Semua file terkirim', true);
      showToast(filesToSend.length + ' file berhasil dikirim!', 'success');

      saveHistory({
        id: batchId,
        direction: 'send',
        room: state.roomCode,
        count: filesToSend.length,
        totalBytes,
        sampleName: filesToSend[0].file.name,
        timestamp: Date.now()
      });

      if (state.conn && state.conn.open) {
        setSendStatus('connected', 'Penerima terhubung', false);
      }
    } catch (err) {
      if (state.conn && state.conn.open && state.cancelSend) {
        try {
          sendJson({ type: 'batch-cancel', batchId });
        } catch (e) {}
      }
      el.sendProgressLabel.textContent = err && err.message ? err.message : 'Pengiriman terhenti.';
      showToast(err && err.message ? err.message : 'Pengiriman gagal.', 'error');
      if (state.conn && state.conn.open) {
        setSendStatus('connected', 'Penerima terhubung', false);
      }
    } finally {
      state.isSending = false;
      state.ackWaiter = null;
      el.btnCancelSend.hidden = true;
      el.btnStartSend.hidden = false;
      updateSendButtonState();
    }
  }

  /* ========== Mode TERIMA ========== */

  function setRecvStatus(mode, text, showDisconnect) {
    el.recvStatusPill.dataset.state = mode;
    el.recvStatusText.textContent = text;
    el.btnRecvDisconnect.hidden = !showDisconnect;
  }

  function resetReceiveUi() {
    el.recvConnectCard.hidden = false;
    el.recvProgressCard.hidden = true;
    el.recvCompleteCard.hidden = true;
    el.btnRecvConnect.disabled = false;
    el.btnRecvConnect.textContent = 'Hubungkan';
    setRecvStatus('idle', 'Belum terhubung', false);
    renderRelayUi();
    renderFolderUi();
  }

  function clearReceivedFiles() {
    state.receivedFiles.forEach((f) => {
      if (f.previewUrl) {
        URL.revokeObjectURL(f.previewUrl);
      }
    });
    state.receivedFiles = [];
    renderReceivedFiles();
    el.recvCompleteCard.hidden = true;
  }

  function openReceiveMode(prefillCode) {
    destroyPeer();
    clearReceivedFiles();
    switchView('receive');
    resetReceiveUi();
    if (prefillCode) {
      const code = extractRoomCode(prefillCode);
      el.recvCodeInput.value = formatRoomCode(code);
      if (code.length === 6) {
        connectToRoom(code);
      }
    } else {
      el.recvCodeInput.value = '';
    }
  }

  function connectToRoom(rawInput) {
    const code = extractRoomCode(rawInput);
    if (code.length !== 6) {
      showToast('Kode ruang harus 6 karakter.', 'error');
      return;
    }
    if (typeof window.Peer === 'undefined') {
      setRecvStatus('error', 'Layanan penghubung belum termuat. Periksa internet Anda.', false);
      return;
    }

    destroyPeer();
    state.roomCode = code;
    state.recvStage = 'server';
    el.recvCodeInput.value = formatRoomCode(code);
    el.btnRecvConnect.disabled = true;
    el.btnRecvConnect.textContent = 'Menghubungkan...';
    setRecvStatus('waiting', 'Menyiapkan sambungan...', true);

    let peer = null;
    try {
      peer = new window.Peer(getPeerConfig());
    } catch (e) {
      el.btnRecvConnect.disabled = false;
      el.btnRecvConnect.textContent = 'Hubungkan';
      setRecvStatus('error', 'Gagal memulai sambungan. Muat ulang halaman lalu coba lagi.', false);
      return;
    }
    state.peer = peer;

    state.connectTimer = setTimeout(() => {
      if (!state.conn || !state.conn.open) {
        const stage = state.recvStage;
        const usedRelay = state.useRelay;
        destroyPeer();
        el.btnRecvConnect.disabled = false;
        el.btnRecvConnect.textContent = 'Hubungkan';
        if (stage === 'server') {
          setRecvStatus('error', 'Layanan penghubung lambat merespons. Periksa internet Anda.', false);
        } else if (stage === 'ice') {
          setRecvStatus(
            'error',
            usedRelay
              ? 'Sambungan gagal menembus jaringan. Coba tunggu sebentar lalu tekan Hubungkan lagi.'
              : 'Jalur langsung terhalang jaringan. Cek Wi-Fi/hotspot, atau nyalakan Jembatan hanya untuk file kecil.',
            false
          );
        } else {
          setRecvStatus(
            'error',
            'Pengirim belum merespons. Pastikan layar Kirim File di pengirim tetap terbuka.',
            false
          );
        }
      }
    }, CONNECT_TIMEOUT_MS);

    peer.on('open', () => {
      if (state.peer !== peer) return;
      state.recvStage = 'signal';
      setRecvStatus('waiting', 'Menghubungi ruang ' + formatRoomCode(code) + '...', true);

      const targetId = PEER_PREFIX + code.toLowerCase();
      let conn = null;
      try {
        conn = peer.connect(targetId, { reliable: true, serialization: 'binary' });
      } catch (e) {
        destroyPeer();
        el.btnRecvConnect.disabled = false;
        el.btnRecvConnect.textContent = 'Hubungkan';
        setRecvStatus('error', 'Tidak dapat menghubungi ruang ini. Coba muat ulang halaman.', false);
        return;
      }
      state.conn = conn;
      attachIceWatcher(conn, 'receiver');

      conn.on('open', () => {
        if (state.conn !== conn) return;
        clearTimers();
        state.recvStage = 'open';
        startHeartbeat(conn);
        scheduleRouteCheck(conn);
        el.recvConnectCard.hidden = true;
        setRecvStatus('connected', 'Terhubung ke ruang ' + formatRoomCode(code), true);
        showToast('Berhasil terhubung dengan pengirim!', 'success');
      });

      conn.on('data', (raw) => {
        state.incomingQueue = state.incomingQueue
          .then(() => handleIncomingData(raw))
          .catch(() => {});
      });

      conn.on('close', () => {
        if (state.conn !== conn) return;
        abortActiveWritable();
        clearTimers();
        state.conn = null;
        state.connectionRoute = 'idle';
        state.isReceiving = false;
        state.incomingBatch = null;
        state.incomingFile = null;
        state.recvStage = 'idle';
        renderRelayUi();
        el.recvConnectCard.hidden = false;
        el.btnRecvConnect.disabled = false;
        el.btnRecvConnect.textContent = 'Hubungkan';
        setRecvStatus('idle', 'Koneksi dengan pengirim berakhir.', false);
      });

      conn.on('error', () => {
        clearTimers();
        el.btnRecvConnect.disabled = false;
        el.btnRecvConnect.textContent = 'Hubungkan';
        setRecvStatus('error', 'Sambungan terganggu. Silakan coba lagi.', false);
      });
    });

    peer.on('disconnected', () => {
      if (state.peer !== peer || peer.destroyed) return;
      if (state.conn && state.conn.open) return;
      try {
        peer.reconnect();
      } catch (e) {}
    });

    peer.on('error', (err) => {
      if (state.peer !== peer) return;
      clearTimers();
      el.btnRecvConnect.disabled = false;
      el.btnRecvConnect.textContent = 'Hubungkan';
      if (err && err.type === 'peer-unavailable') {
        setRecvStatus('error', 'Ruang tidak ditemukan. Pastikan kode benar & pengirim aktif.', false);
      } else {
        setRecvStatus('error', 'Gagal terhubung. Periksa koneksi internet Anda.', false);
      }
    });
  }

  async function handleIncomingData(raw) {
    if (typeof raw === 'string') {
      let msg = null;
      try {
        msg = JSON.parse(raw);
      } catch (e) {
        return;
      }

      if (msg.type === 'ping') {
        try {
          sendJson({ type: 'pong' });
        } catch (e) {}
        return;
      }

      if (msg.type === 'batch-start') {
        state.isReceiving = true;
        state.incomingBatch = {
          batchId: msg.batchId,
          totalFiles: Number(msg.totalFiles) || 0,
          totalBytes: Number(msg.totalBytes) || 0,
          receivedBytes: 0,
          startedAt: Date.now(),
          firstFileName: '',
          receivedCount: 0,
          lastPaint: 0,
          usedNames: new Set()
        };
        if (!state.saveDirHandle && state.incomingBatch.totalBytes > LARGE_MEMORY_WARN_BYTES) {
          showToast(
            supportsDirectoryPicker()
              ? 'File sangat besar. Lain kali pilih Folder agar browser tidak macet.'
              : 'File sangat besar untuk memori HP. Pastikan layar tetap menyala.',
            ''
          );
        }
        el.recvProgressCard.hidden = false;
        el.recvProgressLabel.textContent = 'Menyiapkan penerimaan...';
        el.recvProgressPercent.textContent = '0%';
        el.recvProgressBar.style.width = '0%';
        el.recvProgressDetail.textContent = '0 B / ' + formatBytes(state.incomingBatch.totalBytes);
        setRecvStatus('busy', 'Menerima file dari pengirim...', true);
        return;
      }

      if (msg.type === 'file-start') {
        if (state.incomingBatch && !state.incomingBatch.firstFileName) {
          state.incomingBatch.firstFileName = msg.name;
        }
        const safeName = uniqueFileName(
          msg.name,
          state.incomingBatch ? state.incomingBatch.usedNames : new Set()
        );
        const fileObj = {
          id: msg.id,
          index: msg.index,
          name: sanitizeFilename(msg.name),
          savedName: safeName,
          size: Number(msg.size) || 0,
          mime: msg.mime || 'application/octet-stream',
          chunks: [],
          receivedBytes: 0,
          directToDisk: false,
          writable: null
        };

        if (state.saveDirHandle) {
          try {
            const fileHandle = await state.saveDirHandle.getFileHandle(safeName, { create: true });
            const writable = await fileHandle.createWritable();
            fileObj.directToDisk = true;
            fileObj.writable = writable;
          } catch (e) {
            fileObj.directToDisk = false;
            fileObj.writable = null;
            showToast('Gagal menulis ke folder pilihan. Beralih ke memori browser.', 'error');
          }
        }

        state.incomingFile = fileObj;
        el.recvProgressLabel.textContent = 'Menerima: ' + msg.name;
        return;
      }

      if (msg.type === 'file-end' && state.incomingFile) {
        const f = state.incomingFile;
        state.incomingFile = null;

        if (f.directToDisk && f.writable) {
          try {
            await f.writable.close();
          } catch (e) {
            showToast('Ada kendala saat menutup file ' + f.savedName, 'error');
          }
          state.receivedFiles.push({
            id: f.id + '_' + Date.now(),
            name: f.savedName,
            size: f.receivedBytes,
            mime: f.mime,
            blob: null,
            previewUrl: '',
            downloaded: true,
            savedToDisk: true
          });
        } else {
          const blob = new Blob(f.chunks, { type: f.mime });
          f.chunks = [];

          const isImage = f.mime.startsWith('image/') && blob.size <= MAX_PREVIEW_BYTES;
          const previewUrl = isImage ? URL.createObjectURL(blob) : '';

          state.receivedFiles.push({
            id: f.id + '_' + Date.now(),
            name: f.name,
            size: blob.size,
            mime: f.mime,
            blob,
            previewUrl,
            downloaded: false,
            savedToDisk: false
          });
        }

        if (state.incomingBatch) {
          state.incomingBatch.receivedCount++;
          try {
            sendJson({
              type: 'file-ack',
              batchId: state.incomingBatch.batchId,
              index: f.index,
              id: f.id
            });
          } catch (e) {}
        }
        renderReceivedFiles();
        return;
      }

      if (msg.type === 'batch-end' && state.incomingBatch) {
        const batch = state.incomingBatch;
        state.isReceiving = false;
        state.incomingBatch = null;
        el.recvProgressPercent.textContent = '100%';
        el.recvProgressBar.style.width = '100%';
        el.recvProgressLabel.textContent = 'Semua file selesai diterima!';
        setRecvStatus('connected', 'Terhubung ke ruang ' + formatRoomCode(state.roomCode), true);

        saveHistory({
          id: batch.batchId,
          direction: 'receive',
          room: state.roomCode,
          count: batch.receivedCount,
          totalBytes: batch.totalBytes,
          sampleName: batch.firstFileName || 'File',
          timestamp: Date.now()
        });

        renderReceivedFiles();
        showToast(
          state.saveDirHandle
            ? batch.receivedCount + ' file selesai disimpan ke folder!'
            : batch.receivedCount + ' file siap diunduh!',
          'success'
        );
        return;
      }

      if (msg.type === 'batch-cancel') {
        abortActiveWritable();
        state.isReceiving = false;
        state.incomingBatch = null;
        state.incomingFile = null;
        el.recvProgressLabel.textContent = 'Pengiriman dibatalkan oleh pengirim.';
        setRecvStatus('connected', 'Terhubung ke ruang ' + formatRoomCode(state.roomCode), true);
        showToast('Pengirim membatalkan pengiriman.', 'error');
        return;
      }
      return;
    }

    // Potongan data file
    const currentFile = state.incomingFile;
    if (!currentFile) return;

    let buffer = null;
    if (raw instanceof ArrayBuffer) {
      buffer = raw;
    } else if (ArrayBuffer.isView(raw)) {
      buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    } else if (typeof Blob !== 'undefined' && raw instanceof Blob) {
      buffer = await raw.arrayBuffer();
    } else {
      return;
    }

    if (currentFile.directToDisk && currentFile.writable) {
      try {
        await currentFile.writable.write(buffer);
      } catch (e) {
        currentFile.directToDisk = false;
        currentFile.writable = null;
        currentFile.chunks.push(buffer);
        showToast('Penulisan ke folder terganggu. Sisa file ditampung sementara di browser.', 'error');
      }
    } else {
      currentFile.chunks.push(buffer);
    }

    currentFile.receivedBytes += buffer.byteLength;

    if (state.incomingBatch) {
      state.incomingBatch.receivedBytes += buffer.byteLength;
      const now = Date.now();
      if (
        now - state.incomingBatch.lastPaint >= 90 ||
        state.incomingBatch.receivedBytes >= state.incomingBatch.totalBytes
      ) {
        state.incomingBatch.lastPaint = now;
        const pct =
          state.incomingBatch.totalBytes > 0
            ? Math.min(100, Math.round((state.incomingBatch.receivedBytes / state.incomingBatch.totalBytes) * 100))
            : 100;
        const elapsed = Math.max(0.2, (now - state.incomingBatch.startedAt) / 1000);
        const speed = state.incomingBatch.receivedBytes / elapsed;
        el.recvProgressPercent.textContent = pct + '%';
        el.recvProgressBar.style.width = pct + '%';
        el.recvProgressDetail.textContent =
          formatBytes(state.incomingBatch.receivedBytes) +
          ' / ' +
          formatBytes(state.incomingBatch.totalBytes) +
          ' · ' +
          formatBytes(speed) +
          '/dtk';
      }
    }
  }

  function renderReceivedFiles() {
    const items = state.receivedFiles;
    if (items.length === 0) {
      el.recvCompleteCard.hidden = true;
      el.recvFileList.innerHTML = '';
      return;
    }

    const totalBytes = items.reduce((acc, f) => acc + f.size, 0);
    const pendingItems = items.filter((f) => !f.savedToDisk && f.blob);

    el.recvCompleteCard.hidden = false;
    el.recvSummaryTitle.textContent = items.length + ' file diterima';
    el.recvSummaryMeta.textContent = 'Total ukuran ' + formatBytes(totalBytes);

    if (pendingItems.length === 0) {
      el.btnDownloadAll.hidden = true;
      el.recvDownloadHint.textContent =
        'Semua file sudah tersimpan langsung ke folder pilihan Anda.';
    } else {
      el.btnDownloadAll.hidden = false;
      if (!state.isZipping) {
        el.btnDownloadAll.disabled = false;
        el.btnDownloadAll.textContent =
          pendingItems.length === 1
            ? 'Unduh File'
            : 'Unduh Semua (' + pendingItems.length + ' File)';
      }
      el.recvDownloadHint.textContent =
        'Jika lebih dari 1 file, otomatis dikemas menjadi 1 file arsip (.zip) agar praktis.';
    }

    el.recvFileList.innerHTML = items
      .map((f, idx) => {
        const thumb = f.previewUrl
          ? '<img src="' + f.previewUrl + '" alt="" loading="lazy" />'
          : escapeHtml(getFileBadge(f.name, f.mime));
        const actionHtml = f.savedToDisk
          ? '<span class="file-status">Tersimpan</span>'
          : '<button type="button" class="btn btn-secondary btn-sm" data-download-idx="' + idx + '">' +
              (f.downloaded ? 'Unduh Ulang' : 'Unduh') +
            '</button>';
        const subExtra = f.savedToDisk
          ? ' · Tersimpan di folder'
          : f.downloaded
          ? ' · Terunduh'
          : '';
        return (
          '<div class="file-item">' +
            '<div class="file-thumb">' + thumb + '</div>' +
            '<div class="file-meta">' +
              '<div class="file-name">' + escapeHtml(f.name) + '</div>' +
              '<div class="file-sub">' + escapeHtml(formatBytes(f.size)) + subExtra + '</div>' +
            '</div>' +
            actionHtml +
          '</div>'
        );
      })
      .join('');
  }

  async function downloadAllReceived() {
    const items = state.receivedFiles.filter((f) => !f.savedToDisk && f.blob);
    if (items.length === 0 || state.isZipping) return;

    if (items.length === 1) {
      const f = items[0];
      downloadBlob(f.blob, f.name);
      f.downloaded = true;
      renderReceivedFiles();
      showToast('Mengunduh ' + f.name, 'success');
      return;
    }

    if (typeof window.JSZip !== 'undefined') {
      state.isZipping = true;
      el.btnDownloadAll.disabled = true;
      el.btnDownloadAll.textContent = 'Menyiapkan ZIP... 0%';

      try {
        const zip = new window.JSZip();
        const usedNames = new Set();
        items.forEach((f) => {
          zip.file(uniqueFileName(f.name, usedNames), f.blob);
        });

        const zipBlob = await zip.generateAsync(
          { type: 'blob', compression: 'STORE' },
          (meta) => {
            el.btnDownloadAll.textContent = 'Menyiapkan ZIP... ' + Math.round(meta.percent) + '%';
          }
        );

        const zipName = makeZipName();
        downloadBlob(zipBlob, zipName);
        items.forEach((f) => {
          f.downloaded = true;
        });
        showToast('Semua ' + items.length + ' file diunduh dalam 1 ZIP!', 'success');
      } catch (e) {
        await downloadSequentialFallback(items);
      } finally {
        state.isZipping = false;
        renderReceivedFiles();
      }
      return;
    }

    await downloadSequentialFallback(items);
  }

  async function downloadSequentialFallback(items) {
    state.isZipping = true;
    el.btnDownloadAll.disabled = true;
    const usedNames = new Set();
    showToast('Mengunduh ' + items.length + ' file secara berurutan...', '');
    for (let i = 0; i < items.length; i++) {
      const f = items[i];
      el.btnDownloadAll.textContent = 'Mengunduh ' + (i + 1) + '/' + items.length + '...';
      downloadBlob(f.blob, uniqueFileName(f.name, usedNames));
      f.downloaded = true;
      await delay(450);
    }
    state.isZipping = false;
    renderReceivedFiles();
    showToast('Semua file sudah diproses untuk diunduh.', 'success');
  }

  /* ========== Pemindai QR ========== */

  function stopScanner() {
    if (state.scannerRaf) {
      cancelAnimationFrame(state.scannerRaf);
      state.scannerRaf = null;
    }
    if (state.scannerStream) {
      state.scannerStream.getTracks().forEach((t) => t.stop());
      state.scannerStream = null;
    }
    el.scannerVideo.srcObject = null;
  }

  function closeScanner() {
    stopScanner();
    el.modalScanner.hidden = true;
  }

  async function openScanner() {
    el.modalScanner.hidden = false;
    el.scannerStatus.textContent = 'Menyalakan kamera...';

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      el.scannerStatus.textContent = 'Kamera tidak tersedia. Gunakan tombol "Pilih Foto QR dari Galeri".';
      return;
    }
    if (typeof window.jsQR === 'undefined') {
      el.scannerStatus.textContent = 'Pemindai QR belum termuat. Ketik kode ruang secara manual.';
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false
      });
      state.scannerStream = stream;
      el.scannerVideo.srcObject = stream;
      await el.scannerVideo.play();
      el.scannerStatus.textContent = 'Arahkan kamera ke kode QR pada layar pengirim.';
      scanFrameLoop();
    } catch (e) {
      el.scannerStatus.textContent = 'Izin kamera ditolak. Gunakan tombol "Pilih Foto QR dari Galeri".';
    }
  }

  function scanFrameLoop() {
    if (!state.scannerStream) return;
    const video = el.scannerVideo;
    if (video.readyState === video.HAVE_ENOUGH_DATA) {
      const canvas = el.scannerCanvas;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const result = window.jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: 'dontInvert'
      });
      if (result && result.data) {
        const code = extractRoomCode(result.data);
        if (code.length === 6) {
          closeScanner();
          el.recvCodeInput.value = formatRoomCode(code);
          connectToRoom(code);
          return;
        }
      }
    }
    state.scannerRaf = requestAnimationFrame(scanFrameLoop);
  }

  function decodeQrImageFile(file) {
    if (!file || typeof window.jsQR === 'undefined') return;
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const canvas = el.scannerCanvas;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      canvas.width = img.width;
      canvas.height = img.height;
      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const result = window.jsQR(imageData.data, imageData.width, imageData.height);
      URL.revokeObjectURL(url);
      if (result && result.data) {
        const code = extractRoomCode(result.data);
        if (code.length === 6) {
          closeScanner();
          el.recvCodeInput.value = formatRoomCode(code);
          connectToRoom(code);
          return;
        }
      }
      el.scannerStatus.textContent = 'Kode QR tidak terbaca dari foto ini. Coba foto yang lebih jelas.';
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      el.scannerStatus.textContent = 'Foto tidak dapat dibuka.';
    };
    img.src = url;
  }

  /* ========== Event Listeners ========== */

  function bindEvents() {
    el.btnThemeToggle.addEventListener('click', () => {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    });

    el.btnBrandHome.addEventListener('click', () => leaveCurrentView('home'));
    el.btnGoSend.addEventListener('click', openSendMode);
    el.btnGoReceive.addEventListener('click', () => openReceiveMode(''));
    el.btnSendBack.addEventListener('click', () => leaveCurrentView('home'));
    el.btnRecvBack.addEventListener('click', () => leaveCurrentView('home'));

    if (el.btnSendRelayToggle) {
      el.btnSendRelayToggle.addEventListener('click', toggleRelayMode);
    }
    if (el.btnRecvRelayToggle) {
      el.btnRecvRelayToggle.addEventListener('click', toggleRelayMode);
    }
    if (el.btnPickFolder) {
      el.btnPickFolder.addEventListener('click', chooseSaveFolder);
    }
    if (el.btnClearFolder) {
      el.btnClearFolder.addEventListener('click', clearSaveFolder);
    }

    el.btnClearHistory.addEventListener('click', () => {
      openConfirm(
        'Hapus Riwayat?',
        'Semua catatan riwayat transfer lokal di perangkat ini akan dihapus.',
        'Hapus',
        () => {
          try {
            localStorage.removeItem(HISTORY_KEY);
          } catch (e) {}
          renderHistory();
          showToast('Riwayat berhasil dihapus.', 'success');
        }
      );
    });

    // Kirim
    el.btnCopyCode.addEventListener('click', () =>
      copyText(state.roomCode, 'Kode ruang disalin: ' + formatRoomCode(state.roomCode))
    );
    el.btnCopyLink.addEventListener('click', () =>
      copyText(buildShareLink(state.roomCode), 'Tautan ruang berhasil disalin!')
    );
    el.btnNewRoom.addEventListener('click', () => {
      if (state.isSending) {
        showToast('Batalkan pengiriman terlebih dahulu.', 'error');
        return;
      }
      state.roomCode = generateRoomCode();
      el.sendRoomCode.textContent = formatRoomCode(state.roomCode);
      renderQrCode(state.roomCode);
      startSenderPeer();
    });
    el.btnSendRetry.addEventListener('click', startSenderPeer);

    el.btnPickFiles.addEventListener('click', (e) => {
      e.stopPropagation();
      el.sendFileInput.click();
    });
    el.sendDropzone.addEventListener('click', () => el.sendFileInput.click());
    el.sendDropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        el.sendFileInput.click();
      }
    });
    el.sendDropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      el.sendDropzone.classList.add('is-drag');
    });
    el.sendDropzone.addEventListener('dragleave', () => {
      el.sendDropzone.classList.remove('is-drag');
    });
    el.sendDropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      el.sendDropzone.classList.remove('is-drag');
      if (e.dataTransfer && e.dataTransfer.files) {
        addSelectedFiles(e.dataTransfer.files);
      }
    });
    el.sendFileInput.addEventListener('change', (e) => {
      addSelectedFiles(e.target.files);
      el.sendFileInput.value = '';
    });

    el.sendFileList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove-idx]');
      if (!btn || state.isSending) return;
      const idx = Number(btn.dataset.removeIdx);
      state.selectedFiles.splice(idx, 1);
      renderSelectedFiles();
      updateSendButtonState();
    });

    el.btnClearSelected.addEventListener('click', () => {
      if (state.isSending) return;
      state.selectedFiles = [];
      renderSelectedFiles();
      updateSendButtonState();
    });

    el.btnStartSend.addEventListener('click', requestSendBatch);
    el.btnCancelSend.addEventListener('click', () => {
      state.cancelSend = true;
      if (state.ackWaiter) {
        state.ackWaiter.reject(new Error('Pengiriman dibatalkan.'));
        state.ackWaiter = null;
      }
    });

    // Terima
    el.btnRecvConnect.addEventListener('click', () => connectToRoom(el.recvCodeInput.value));
    el.recvCodeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        connectToRoom(el.recvCodeInput.value);
      }
    });
    el.btnRecvDisconnect.addEventListener('click', () => {
      if (hasUndownloadedFiles()) {
        openConfirm(
          'Putuskan Koneksi?',
          'Ada file yang belum diunduh. Daftar file masih tetap bisa Anda unduh selama halaman ini tidak ditutup.',
          'Putuskan',
          () => {
            destroyPeer();
            el.recvConnectCard.hidden = false;
            el.btnRecvConnect.disabled = false;
            el.btnRecvConnect.textContent = 'Hubungkan';
            setRecvStatus('idle', 'Koneksi diputus.', false);
          }
        );
      } else {
        destroyPeer();
        el.recvConnectCard.hidden = false;
        el.btnRecvConnect.disabled = false;
        el.btnRecvConnect.textContent = 'Hubungkan';
        setRecvStatus('idle', 'Koneksi diputus.', false);
      }
    });

    el.btnDownloadAll.addEventListener('click', downloadAllReceived);
    el.btnClearReceived.addEventListener('click', () => {
      if (hasUndownloadedFiles()) {
        openConfirm(
          'Bersihkan Daftar?',
          'Ada file yang belum diunduh. Yakin ingin menghapusnya dari daftar?',
          'Hapus',
          () => {
            clearReceivedFiles();
            el.recvProgressCard.hidden = true;
          }
        );
      } else {
        clearReceivedFiles();
        el.recvProgressCard.hidden = true;
      }
    });

    el.recvFileList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-download-idx]');
      if (!btn) return;
      const idx = Number(btn.dataset.downloadIdx);
      const f = state.receivedFiles[idx];
      if (!f || !f.blob) return;
      downloadBlob(f.blob, f.name);
      f.downloaded = true;
      renderReceivedFiles();
    });

    // Scanner
    el.btnOpenScanner.addEventListener('click', openScanner);
    el.btnCloseScanner.addEventListener('click', closeScanner);
    el.modalScanner.addEventListener('click', (e) => {
      if (e.target === el.modalScanner) closeScanner();
    });
    el.btnScanImage.addEventListener('click', () => el.scannerFileInput.click());
    el.scannerFileInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) decodeQrImageFile(file);
      el.scannerFileInput.value = '';
    });

    // Confirm modal
    el.btnConfirmCancel.addEventListener('click', closeConfirm);
    el.modalConfirm.addEventListener('click', (e) => {
      if (e.target === el.modalConfirm) closeConfirm();
    });
    el.btnConfirmOk.addEventListener('click', () => {
      const cb = state.confirmCallback;
      closeConfirm();
      if (typeof cb === 'function') cb();
    });

    // Jaga koneksi saat kembali ke layar aplikasi
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (state.view === 'send' || state.view === 'receive') {
        requestWakeLock();
      }
      if (state.view === 'send' && state.peer && !state.peer.destroyed && state.peer.disconnected) {
        try {
          state.peer.reconnect();
        } catch (e) {}
      }
    });

    // Install PWA
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.installPrompt = e;
      el.btnInstall.hidden = false;
    });
    el.btnInstall.addEventListener('click', async () => {
      if (!state.installPrompt) return;
      state.installPrompt.prompt();
      try {
        await state.installPrompt.userChoice;
      } catch (e) {}
      state.installPrompt = null;
      el.btnInstall.hidden = true;
    });

    window.addEventListener('beforeunload', (e) => {
      if (state.isSending || state.isReceiving || hasUndownloadedFiles()) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  /* ========== Inisialisasi ========== */

  function init() {
    applyTheme(state.theme);
    renderRelayUi();
    renderFolderUi();
    renderHistory();
    bindEvents();

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      });
    }

    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    if (roomParam && extractRoomCode(roomParam).length === 6) {
      openReceiveMode(roomParam);
    }
  }

  init();
})();
