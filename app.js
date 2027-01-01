(function () {
  'use strict';

  const THEME_KEY = 'nyalur_theme';
  const HISTORY_KEY = 'nyalur_history_v2';
  const PEER_PREFIX = 'nyalur-p2p-v2-';
  const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const CHUNK_SIZE = 64 * 1024;
  const MAX_BUFFER_BYTES = 1024 * 1024;
  const LOW_BUFFER_BYTES = 512 * 1024;
  const MAX_PREVIEW_BYTES = 8 * 1024 * 1024;
  const MAX_HISTORY_ITEMS = 30;

  const ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' }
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

  const state = {
    view: 'home',
    theme: document.documentElement.getAttribute('data-theme') || 'dark',
    peer: null,
    conn: null,
    heartbeatTimer: null,
    connectTimer: null,
    roomCode: '',
    retryAttempts: 0,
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
    confirmCallback: null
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

  function cleanCode(text) {
    return String(text || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 6);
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
    }, 3200);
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
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function hasUndownloadedFiles() {
    return state.receivedFiles.some((f) => !f.downloaded);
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

  function clearTimers() {
    if (state.heartbeatTimer) {
      clearInterval(state.heartbeatTimer);
      state.heartbeatTimer = null;
    }
    if (state.connectTimer) {
      clearTimeout(state.connectTimer);
      state.connectTimer = null;
    }
  }

  function destroyPeer() {
    clearTimers();
    state.cancelSend = true;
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
    if (state.peer) {
      try {
        state.peer.destroy();
      } catch (e) {}
      state.peer = null;
    }
    state.conn = null;
    updateSendButtonState();
    setSendStatus('waiting', 'Menyiapkan ruang...', false);

    const peerId = PEER_PREFIX + state.roomCode.toLowerCase();
    const peer = new window.Peer(peerId, {
      debug: 0,
      config: { iceServers: ICE_SERVERS }
    });
    state.peer = peer;

    peer.on('open', () => {
      if (state.peer !== peer) return;
      state.retryAttempts = 0;
      setSendStatus('waiting', 'Menunggu penerima bergabung...', false);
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

      conn.on('open', () => {
        if (state.conn !== conn) return;
        startHeartbeat(conn);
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
        clearTimers();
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
        setSendStatus('error', 'Sambungan bermasalah. Coba sambung ulang.', true);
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
    if (!dc) return;
    while (dc.bufferedAmount > MAX_BUFFER_BYTES) {
      if (state.cancelSend || !conn.open) throw new Error('Pengiriman dibatalkan.');
      await delay(15);
      if (dc.bufferedAmount <= LOW_BUFFER_BYTES) break;
    }
  }

  function waitForAck(batchId, index) {
    return new Promise((resolve, reject) => {
      state.ackWaiter = { batchId, index, resolve, reject };
    });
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
      const
