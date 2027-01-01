const CHUNK_SIZE = 512 * 1024;
const MAX_BUFFERED_BYTES = 4 * 1024 * 1024;
const ACK_TIMEOUT_MS = 10 * 60 * 1000;

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function getConnectionDiagnostics(conn) {
  const pc = conn && conn.peerConnection;
  if (!pc || typeof pc.getStats !== 'function') {
    return { route: 'unknown', label: 'Jalur belum terdeteksi', localType: null, remoteType: null, rttMs: null, bitrateMbps: null };
  }

  try {
    const stats = await pc.getStats();
    let pair = null;

    // Prioritaskan pasangan yang benar-benar dipilih oleh transport.
    stats.forEach(report => {
      if (report.type === 'transport' && report.selectedCandidatePairId) {
        pair = stats.get(report.selectedCandidatePairId) || pair;
      }
    });

    if (!pair) {
      const candidatePairs = [];
      stats.forEach(report => {
        if (report.type === 'candidate-pair' && report.state === 'succeeded') {
          candidatePairs.push(report);
        }
      });
      pair = candidatePairs.find(item => item.selected === true)
        || candidatePairs.find(item => item.nominated === true)
        || candidatePairs[0]
        || null;
    }

    if (!pair) {
      return { route: 'unknown', label: 'Jalur belum terdeteksi', localType: null, remoteType: null, rttMs: null, bitrateMbps: null };
    }

    const local = stats.get(pair.localCandidateId);
    const remote = stats.get(pair.remoteCandidateId);
    const localType = local && local.candidateType ? local.candidateType : 'unknown';
    const remoteType = remote && remote.candidateType ? remote.candidateType : 'unknown';
    const relay = localType === 'relay' || remoteType === 'relay';

    let label = 'Langsung P2P';
    if (relay) {
      const sides = [];
      if (localType === 'relay') sides.push('perangkat ini');
      if (remoteType === 'relay') sides.push('perangkat lawan');
      label = 'Relay terdeteksi dari ' + sides.join(' dan ');
    }

    return {
      route: relay ? 'relay' : 'direct',
      label,
      localType,
      remoteType,
      rttMs: Number.isFinite(pair.currentRoundTripTime)
        ? Math.round(pair.currentRoundTripTime * 1000)
        : null,
      bitrateMbps: Number.isFinite(pair.availableOutgoingBitrate)
        ? Math.round(pair.availableOutgoingBitrate / 100000) / 10
        : null
    };
  } catch {
    return { route: 'unknown', label: 'Jalur belum terdeteksi', localType: null, remoteType: null, rttMs: null, bitrateMbps: null };
  }
}
export function requestNotificationPermission() {
  if (typeof Notification === 'undefined') return Promise.resolve('denied');
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Promise.resolve(Notification.permission);
  }
  return Notification.requestPermission();
}

// Batasi antrean DataChannel agar pengirim tidak menumpuk puluhan MB
// di memori browser sementara penerima masih memproses data.
async function waitForBufferDrain(conn, threshold, onTick) {
  const channel = conn.dataChannel;
  if (!channel || typeof channel.bufferedAmount !== 'number') return;

  const deadline = Date.now() + ACK_TIMEOUT_MS;
  while (channel.bufferedAmount > threshold) {
    if (!conn.open || channel.readyState !== 'open') {
      throw new Error('Koneksi terputus saat mengirim file.');
    }
    if (Date.now() > deadline) {
      throw new Error('Pengiriman tertahan terlalu lama. Periksa kestabilan jaringan kedua perangkat.');
    }
    if (onTick) onTick();
    await delay(50);
  }
  if (onTick) onTick();
}

export function sendFiles(conn, files, onProgress) {
  return new Promise((resolve, reject) => {
    const inputFiles = Array.from(files);
    const fileList = inputFiles.map(file => ({
      name: file.name,
      size: file.size,
      type: file.type || 'application/octet-stream'
    }));
    const totalSize = fileList.reduce((sum, file) => sum + file.size, 0);

    let sending = false;
    let settled = false;
    let ackTimer = null;
    let totalQueued = 0;
    let startTime = 0;

    function cleanup() {
      clearTimeout(ackTimer);
      conn.off('data', handleResponse);
      conn.off('close', handleClose);
      conn.off('error', handleError);
    }

    function fail(error) {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error instanceof Error ? error : new Error(String(error || 'Transfer gagal.')));
    }

    function handleError(error) {
      fail(error || new Error('Koneksi terputus.'));
    }

    function handleClose() {
      fail(new Error('Koneksi terputus sebelum penerima mengonfirmasi file lengkap.'));
    }

    function reportProgress(fileIndex, fileName) {
      if (!onProgress) return;
      const channel = conn.dataChannel;
      const queuedBytes = channel && typeof channel.bufferedAmount === 'number'
        ? channel.bufferedAmount
        : 0;
      // Ini estimasi data yang sudah keluar dari antrean browser, bukan bukti
      // penerimaan. Bukti final tetap berasal dari transfer-ack penerima.
      const progressed = Math.max(0, Math.min(totalSize, totalQueued - queuedBytes));
      const elapsed = Math.max(0.001, (Date.now() - startTime) / 1000);
      onProgress({
        fileIndex,
        fileName,
        fileProgress: totalSize ? Math.min(1, progressed / totalSize) : 0,
        totalProgress: totalSize ? Math.min(1, progressed / totalSize) : 0,
        totalSent: progressed,
        totalSize,
        speed: progressed / elapsed,
        elapsed: Date.now() - startTime
      });
    }

    async function performSend() {
      if (sending || settled) return;
      sending = true;
      startTime = Date.now();

      try {
        for (let i = 0; i < inputFiles.length; i++) {
          const file = inputFiles[i];
          conn.send({
            type: 'file-start',
            index: i,
            name: file.name,
            size: file.size,
            mimeType: file.type || 'application/octet-stream'
          });

          const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
          for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
            await waitForBufferDrain(conn, MAX_BUFFERED_BYTES, () => reportProgress(i, file.name));

            const start = chunkIndex * CHUNK_SIZE;
            const end = Math.min(start + CHUNK_SIZE, file.size);
            const buffer = await file.slice(start, end).arrayBuffer();

            if (!conn.open) throw new Error('Koneksi terputus saat membaca file.');
            conn.send({
              type: 'chunk',
              index: i,
              data: new Uint8Array(buffer)
            });
            totalQueued += end - start;
            reportProgress(i, file.name);
          }

          // Tunggu antrean chunk file kosong sebelum mengirim penanda akhir file.
          await waitForBufferDrain(conn, 0, () => reportProgress(i, file.name));
          conn.send({ type: 'file-end', index: i });
        }

        await waitForBufferDrain(conn, 0, () => reportProgress(inputFiles.length - 1, inputFiles[inputFiles.length - 1]?.name || ''));
        conn.send({ type: 'transfer-complete' });

        ackTimer = setTimeout(() => {
          fail(new Error('File sudah dikirim dari perangkat ini, tetapi konfirmasi penerimaan belum diterima. Periksa perangkat penerima.'));
        }, ACK_TIMEOUT_MS);
      } catch (error) {
        fail(error);
      }
    }

    function handleResponse(data) {
      if (!data || !data.type || settled) return;

      if (data.type === 'accept') {
        void performSend();
        return;
      }

      if (data.type === 'reject') {
        fail(new Error('Transfer ditolak oleh penerima.'));
        return;
      }

      if (data.type === 'transfer-ack') {
        if (!data.integrityOk || data.totalReceived !== totalSize) {
          fail(new Error('Penerima melaporkan ukuran file tidak cocok. Transfer tidak dinyatakan berhasil.'));
          return;
        }
        settled = true;
        cleanup();
        const duration = Date.now() - startTime;
        resolve({
          files: fileList,
          totalSize,
          duration,
          receiverConfirmed: true
        });
      }
    }

    conn.on('data', handleResponse);
    conn.on('close', handleClose);
    conn.on('error', handleError);

    try {
      conn.send({
        type: 'file-offer',
        files: fileList,
        totalSize,
        deviceName: localStorage.getItem('nyalur-device-name') || 'Unknown'
      });
    } catch (error) {
      fail(error);
    }
  });
}

export function receiveFiles(conn, onOffer, onProgress, onFileComplete, onAllComplete) {
  let currentFile = null;
  let chunks = [];
  let receivedSize = 0;
  let totalReceived = 0;
  let totalSize = 0;
  let startTime = Date.now();
  const receivedFiles = [];
  let integrityOk = true;

  function handleData(data) {
    if (!data || !data.type) return;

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
        const len = chunkData && (chunkData.byteLength || chunkData.length) || 0;
        chunks.push(chunkData);
        receivedSize += len;
        totalReceived += len;

        if (onProgress) {
          const elapsed = Math.max(0.001, (Date.now() - startTime) / 1000);
          onProgress({
            fileIndex: data.index,
            fileName: currentFile ? currentFile.name : '',
            fileProgress: currentFile && currentFile.size ? receivedSize / currentFile.size : 0,
            totalProgress: totalSize ? totalReceived / totalSize : 0,
            totalReceived,
            totalSize,
            speed: totalReceived / elapsed,
            elapsed: Date.now() - startTime
          });
        }
        break;
      }

      case 'file-end': {
        const fileIntegrityOk = !!currentFile && receivedSize === currentFile.size;
        if (!fileIntegrityOk) integrityOk = false;

        const blob = new Blob(chunks, {
          type: currentFile ? currentFile.mimeType : 'application/octet-stream'
        });
        const fileInfo = {
          ...currentFile,
          receivedSize,
          integrityOk: fileIntegrityOk
        };
        receivedFiles.push({ ...fileInfo, blob });
        if (onFileComplete) onFileComplete(fileInfo, blob);

        currentFile = null;
        chunks = [];
        receivedSize = 0;
        break;
      }

      case 'transfer-complete': {
        conn.off('data', handleData);
        const result = {
          files: receivedFiles,
          totalSize,
          totalReceived,
          duration: Date.now() - startTime,
          integrityOk: integrityOk && totalReceived === totalSize
        };

        // Pengirim baru boleh menampilkan "Berhasil" setelah penerima selesai
        // membangun file dan mengirim konfirmasi ukuran yang diterima.
        Promise.resolve()
          .then(() => onAllComplete ? onAllComplete(result) : undefined)
          .catch(() => { result.integrityOk = false; })
          .then(() => {
            if (conn.open) {
              conn.send({
                type: 'transfer-ack',
                integrityOk: result.integrityOk,
                totalReceived: result.totalReceived
              });
            }
          });
        break;
      }
    }
  }

  conn.on('data', handleData);
  return {
    accept: () => { startTime = Date.now(); conn.send({ type: 'accept' }); },
    reject: () => {
      conn.off('data', handleData);
      conn.send({ type: 'reject' });
    }
  };
}

export function downloadFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename || 'download';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 300000);
}
