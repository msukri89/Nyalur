const CHUNK_SIZE = 512 * 1024; // 512KB per chunk
const YIELD_EVERY = 1; // Yield after each chunk; burst budget remains ~512KB

/**
 * Meminta izin notifikasi jika browser mendukungnya.
 * Tidak mempengaruhi jalur transfer file.
 */
export function requestNotificationPermission() {
  if (typeof Notification === 'undefined') return Promise.resolve('denied');
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Promise.resolve(Notification.permission);
  }
  return Notification.requestPermission();
}

/**
 * Mengirim file melalui koneksi PeerJS DataConnection.
 * @param {DataConnection} conn - Koneksi PeerJS
 * @param {File[]} files - Array of File objects
 * @param {Function} onProgress - Callback progress
 * @returns {Promise} - Resolves when transfer complete
 */
export function sendFiles(conn, files, onProgress) {
  return new Promise((resolve, reject) => {
    const selectedFiles = Array.from(files || []);
    if (!conn || !conn.open) {
      reject(new Error('Koneksi ke penerima belum siap. Coba hubungkan ulang.'));
      return;
    }
    if (selectedFiles.length === 0) {
      reject(new Error('Belum ada file yang dipilih.'));
      return;
    }

    const fileList = selectedFiles.map(f => ({
      name: f.name,
      size: f.size,
      type: f.type || 'application/octet-stream'
    }));
    const totalSize = fileList.reduce((sum, f) => sum + f.size, 0);
    let settled = false;
    let transferStarted = false;
    let acceptTimer = null;

    function cleanup() {
      if (acceptTimer) clearTimeout(acceptTimer);
      conn.off('data', handleResponse);
      conn.off('close', handleClose);
      conn.off('error', handleConnectionError);
    }

    function fail(error) {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error instanceof Error ? error : new Error(String(error || 'Transfer gagal')));
    }

    function handleConnectionError(err) {
      fail(new Error('Koneksi transfer bermasalah: ' + (err?.message || err || 'kesalahan tidak diketahui')));
    }

    function handleClose() {
      fail(new Error('Koneksi terputus sebelum seluruh file selesai dikirim.'));
    }

    async function handleResponse(data) {
      if (!data || !data.type || settled) return;

      if (data.type === 'accept') {
        if (transferStarted) return;
        transferStarted = true;
        if (acceptTimer) clearTimeout(acceptTimer);
        conn.off('data', handleResponse);

        try {
          let totalSent = 0;
          const startTime = Date.now();

          for (let i = 0; i < selectedFiles.length; i++) {
            if (settled) return;
            const file = selectedFiles[i];

            conn.send({ type: 'file-start', index: i, name: file.name, size: file.size, mimeType: file.type });

            const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
            for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
              if (settled) return;
              const chunkStart = chunkIndex * CHUNK_SIZE;
              const chunkEnd = Math.min(chunkStart + CHUNK_SIZE, file.size);
              const buffer = await file.slice(chunkStart, chunkEnd).arrayBuffer();
              if (settled) return;

              conn.send({ type: 'chunk', index: i, data: new Uint8Array(buffer) });
              totalSent += chunkEnd - chunkStart;

              if (onProgress) {
                const elapsed = (Date.now() - startTime) / 1000;
                onProgress({
                  fileIndex: i,
                  fileName: file.name,
                  fileProgress: file.size > 0 ? chunkEnd / file.size : 1,
                  totalProgress: totalSize > 0 ? totalSent / totalSize : 1,
                  totalSent,
                  totalSize,
                  speed: elapsed > 0 ? totalSent / elapsed : 0,
                  elapsed: Date.now() - startTime
                });
              }

              if (chunkIndex % YIELD_EVERY === YIELD_EVERY - 1) {
                await new Promise(r => setTimeout(r, 0));
              }
            }

            if (settled) return;
            conn.send({ type: 'file-end', index: i });
          }

          if (settled) return;
          conn.send({ type: 'transfer-complete' });
          settled = true;
          cleanup();

          resolve({
            files: fileList,
            totalSize,
            duration: Date.now() - startTime
          });
        } catch (err) {
          fail(err);
        }
      } else if (data.type === 'reject') {
        fail(new Error('Transfer ditolak oleh penerima.'));
      }
    }

    // Pasang listener sebelum mengirim penawaran agar respons penerima tidak terlewat.
    conn.on('data', handleResponse);
    conn.on('close', handleClose);
    conn.on('error', handleConnectionError);

    acceptTimer = setTimeout(() => {
      fail(new Error('Penerima belum merespons. Pastikan penerima menekan tombol Terima.'));
    }, 60000);

    try {
      conn.send({
        type: 'file-offer',
        files: fileList,
        totalSize,
        deviceName: localStorage.getItem('nyalur-device-name') || 'Unknown'
      });
    } catch (err) {
      fail(new Error('Gagal mengirim permintaan transfer: ' + (err?.message || err)));
    }
  });
}

/**
 * Menerima file melalui koneksi PeerJS DataConnection.
 */
export function receiveFiles(conn, onOffer, onProgress, onFileComplete, onAllComplete, onError) {
  let currentFile = null;
  let chunks = [];
  let receivedSize = 0;
  let totalReceived = 0;
  let totalSize = 0;
  let startTime = Date.now();
  const receivedFiles = [];

  let finished = false;

  function cleanup() {
    conn.off('data', handleData);
    conn.off('close', handleClose);
    conn.off('error', handleConnectionError);
  }

  function fail(error) {
    if (finished) return;
    finished = true;
    cleanup();
    if (onError) onError(error instanceof Error ? error : new Error(String(error || 'Koneksi terputus')));
  }

  function handleConnectionError(error) {
    fail(new Error('Koneksi penerimaan bermasalah: ' + (error?.message || error || 'kesalahan tidak diketahui')));
  }

  function handleClose() {
    fail(new Error('Pengirim terputus sebelum seluruh file selesai diterima.'));
  }

  function handleData(data) {
    if (!data || !data.type || finished) return;

    switch (data.type) {
      case 'file-offer':
        totalSize = data.totalSize || 0;
        startTime = Date.now();
        if (onOffer) onOffer(data);
        break;

      case 'file-start':
        currentFile = {
          index: data.index,
          name: data.name,
          size: data.size,
          mimeType: data.mimeType || 'application/octet-stream'
        };
        chunks = [];
        receivedSize = 0;
        break;

      case 'chunk': {
        const chunkData = data.data;
        const len = chunkData.byteLength || chunkData.length || 0;
        chunks.push(chunkData);
        receivedSize += len;
        totalReceived += len;

        if (onProgress) {
          const elapsed = (Date.now() - startTime) / 1000;
          onProgress({
            fileIndex: data.index,
            fileName: currentFile ? currentFile.name : '',
            fileProgress: currentFile ? receivedSize / currentFile.size : 0,
            totalProgress: totalSize > 0 ? totalReceived / totalSize : 0,
            totalReceived: totalReceived,
            totalSize: totalSize,
            speed: elapsed > 0 ? totalReceived / elapsed : 0,
            elapsed: Date.now() - startTime
          });
        }
        break;
      }

      case 'file-end': {
        const blob = new Blob(chunks, { type: currentFile ? currentFile.mimeType : '' });
        const fileInfo = { ...currentFile };
        receivedFiles.push({ ...fileInfo, blob: blob });
        if (onFileComplete) onFileComplete(fileInfo, blob);
        currentFile = null;
        chunks = [];
        receivedSize = 0;
        break;
      }

      case 'transfer-complete':
        finished = true;
        cleanup();
        if (onAllComplete) {
          onAllComplete({
            files: receivedFiles,
            totalSize: totalSize,
            duration: Date.now() - startTime
          });
        }
        break;
    }
  }

  conn.on('data', handleData);
  conn.on('close', handleClose);
  conn.on('error', handleConnectionError);

  return {
    accept: () => conn.send({ type: 'accept' }),
    reject: () => {
      if (finished) return;
      cleanup();
      finished = true;
      conn.send({ type: 'reject' });
    }
  };
}

export function downloadFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'download';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
