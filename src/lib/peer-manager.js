import { writable } from 'svelte/store';
import Peer from 'peerjs';

const ROOM_PREFIX = 'nyalur-';

// Characters that are easy to read/say aloud (no I/O/0/1 confusion)
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function createPeerManager() {
  const { subscribe, set, update } = writable({
    peer: null,
    peerId: null,
    roomCode: null,
    status: 'disconnected',
    connections: [],
    error: null,
    deviceName: ''
  });

  let peerInstance = null;
  let incomingCallback = null;

  function getDeviceName() {
    if (typeof window === 'undefined') return 'Perangkat';
    const stored = localStorage.getItem('nyalur-device-name');
    if (stored) return stored;

    const ua = navigator.userAgent;
    let name = 'Perangkat';
    if (/Android/i.test(ua)) name = 'HP-Android';
    else if (/iPhone/i.test(ua)) name = 'iPhone';
    else if (/iPad/i.test(ua)) name = 'iPad';
    else if (/Mac/i.test(ua)) name = 'Mac';
    else if (/Windows/i.test(ua)) name = 'PC-Windows';
    else if (/Linux/i.test(ua)) name = 'PC-Linux';

    name += '-' + Math.random().toString(36).substring(2, 6).toUpperCase();
    localStorage.setItem('nyalur-device-name', name);
    return name;
  }

  function setDeviceName(name) {
    if (typeof window !== 'undefined' && name) {
      const trimmed = name.trim().substring(0, 20);
      localStorage.setItem('nyalur-device-name', trimmed);
      update(s => ({ ...s, deviceName: trimmed }));
    }
  }

  function generateRoomCode() {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += CODE_CHARS.charAt(Math.floor(Math.random() * CODE_CHARS.length));
    }
    return code;
  }

  const peerConfig = {
    debug: 0,
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' }
      ]
    }
  };

  /**
   * Initialize as SENDER (random peer ID)
   */
  function init() {
    return new Promise((resolve, reject) => {
      _cleanup();
      const deviceName = getDeviceName();
      update(s => ({ ...s, status: 'connecting', error: null, deviceName, roomCode: null }));

      peerInstance = new Peer(peerConfig);
      _bindEvents(peerInstance, resolve, reject);
    });
  }

  /**
   * Initialize as RECEIVER with a short room code
   * Peer ID = 'nyalur-XXXX' where XXXX is the room code
   */
  function initAsReceiver(retries = 3) {
    return new Promise((resolve, reject) => {
      _cleanup();
      const deviceName = getDeviceName();
      const roomCode = generateRoomCode();
      const peerId = ROOM_PREFIX + roomCode;

      update(s => ({ ...s, status: 'connecting', error: null, deviceName, roomCode }));

      peerInstance = new Peer(peerId, peerConfig);

      peerInstance.on('open', (id) => {
        update(s => ({ ...s, peer: peerInstance, peerId: id, roomCode, status: 'connected' }));
        resolve({ peerId: id, roomCode });
      });

      peerInstance.on('error', (err) => {
        // If room code is taken, retry with a new one
        if (err.type === 'unavailable-id' && retries > 0) {
          console.log('Room code taken, retrying...');
          peerInstance.destroy();
          peerInstance = null;
          initAsReceiver(retries - 1).then(resolve).catch(reject);
          return;
        }
        console.error('PeerJS error:', err);
        update(s => ({ ...s, status: 'error', error: err.message || String(err) }));
        reject(err);
      });

      peerInstance.on('disconnected', () => {
        update(s => ({ ...s, status: 'disconnected' }));
        if (peerInstance && !peerInstance.destroyed) {
          setTimeout(() => {
            try { peerInstance.reconnect(); } catch (e) { /* ignore */ }
          }, 3000);
        }
      });

      peerInstance.on('connection', (conn) => {
        // Pasang listener data segera saat objek koneksi diterima.
        // Jangan menunggu event "open": pesan pertama dari pengirim bisa tiba
        // sangat cepat setelah data channel aktif.
        if (incomingCallback) incomingCallback(conn);

        conn.on('open', () => {
          update(s => ({ ...s, connections: [...s.connections, conn] }));
        });
      });

      // Timeout
      setTimeout(() => {
        update(s => {
          if (s.status === 'connecting') {
            reject(new Error('Timeout: tidak bisa terhubung ke server'));
            return { ...s, status: 'error', error: 'Timeout koneksi' };
          }
          return s;
        });
      }, 20000);
    });
  }

  /**
   * Connect to a receiver by room code (4 chars)
   */
  function connectToRoom(roomCode) {
    const code = roomCode.toUpperCase().trim();
    const remotePeerId = ROOM_PREFIX + code;
    return connectTo(remotePeerId);
  }

  /**
   * Pastikan koneksi signaling PeerJS ke server benar-benar aktif sebelum
   * mencoba mencari room. Peer yang disconnected masih bisa hidup, tetapi
   * tidak dapat mengirim permintaan koneksi sampai reconnect berhasil.
   */
  function ensureSignalingConnection(peer, timeoutMs = 15000) {
    if (!peer || peer.destroyed) {
      return Promise.reject(new Error('Koneksi pengirim belum siap. Muat ulang halaman KIRIM FILE.'));
    }
    if (peer.open && !peer.disconnected) {
      update(s => ({ ...s, status: 'connected', error: null }));
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timeout);
        peer.off('open', handleOpen);
        peer.off('error', handleError);
        peer.off('disconnected', handleDisconnected);
      };
      const finish = (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve();
      };
      const handleOpen = () => {
        update(s => ({ ...s, status: 'connected', error: null }));
        finish();
      };
      const handleError = (err) => {
        update(s => ({ ...s, status: 'error', error: err?.message || String(err) }));
        finish(new Error('Gagal menyambungkan kembali ke server PeerJS: ' + (err?.message || err?.type || 'kesalahan server')));
      };
      const handleDisconnected = () => {
        update(s => ({ ...s, status: 'disconnected' }));
      };
      const timeout = setTimeout(() => {
        finish(new Error('Koneksi pengirim ke server PeerJS terputus dan belum pulih. Periksa internet lalu muat ulang halaman.'));
      }, timeoutMs);

      peer.on('open', handleOpen);
      peer.on('error', handleError);
      peer.on('disconnected', handleDisconnected);
      update(s => ({ ...s, status: 'connecting', error: null }));
      try {
        peer.reconnect();
      } catch (err) {
        finish(new Error('Tidak dapat memulihkan koneksi server PeerJS: ' + (err?.message || err)));
      }
    });
  }

  /**
   * Connect to a peer by full peer ID
   */
  async function connectTo(remotePeerId) {
    const activePeer = peerInstance;
    await ensureSignalingConnection(activePeer);
    if (activePeer !== peerInstance || activePeer.destroyed) {
      throw new Error('Koneksi pengirim berubah. Muat ulang halaman lalu coba lagi.');
    }

    const conn = activePeer.connect(remotePeerId, {
      reliable: true,
      serialization: 'binary'
    });

    return new Promise((resolve, reject) => {
      let settled = false;

      const cleanup = () => {
        clearTimeout(timeout);
        conn.off('open', handleOpen);
        conn.off('error', handleConnectionError);
        conn.off('close', handleClose);
        activePeer.off('error', handlePeerError);
      };

      const fail = (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        try { conn.close(); } catch { /* ignore cleanup errors */ }
        reject(error);
      };

      const handleOpen = () => {
        if (settled) return;
        settled = true;
        cleanup();
        update(s => ({ ...s, connections: [...s.connections, conn] }));
        resolve(conn);
      };

      const handleConnectionError = (err) => {
        fail(new Error('Koneksi data gagal: ' + (err?.message || err || 'kesalahan tidak diketahui')));
      };

      const handleClose = () => {
        fail(new Error('Koneksi ditutup sebelum siap. Pastikan penerima masih membuka Nyalur.'));
      };

      const handlePeerError = (err) => {
        if (err?.type === 'peer-unavailable') {
          fail(new Error('Kode room tidak ditemukan atau penerima belum siap. Periksa kode dan coba lagi.'));
        }
      };

      const timeout = setTimeout(() => {
        fail(new Error('Waktu koneksi habis. Pastikan kedua perangkat online dan penerima masih menampilkan kode room.'));
      }, 20000);

      conn.on('open', handleOpen);
      conn.on('error', handleConnectionError);
      conn.on('close', handleClose);
      activePeer.on('error', handlePeerError);

      // Menangani kemungkinan koneksi sudah terbuka sebelum listener dipasang.
      if (conn.open) handleOpen();
    });
  }

  function _bindEvents(peer, resolve, reject) {
    peer.on('open', (id) => {
      update(s => ({ ...s, peer: peer, peerId: id, status: 'connected' }));
      resolve(id);
    });

    peer.on('error', (err) => {
      console.error('PeerJS error:', err);
      update(s => ({ ...s, status: 'error', error: err.message || String(err) }));
      reject(err);
    });

    peer.on('disconnected', () => {
      update(s => ({ ...s, status: 'disconnected' }));
      if (peerInstance && !peerInstance.destroyed) {
        setTimeout(() => {
          try { peerInstance.reconnect(); } catch (e) { /* ignore */ }
        }, 3000);
      }
    });

    peer.on('connection', (conn) => {
      conn.on('open', () => {
        update(s => ({ ...s, connections: [...s.connections, conn] }));
        if (incomingCallback) incomingCallback(conn);
      });
    });

    setTimeout(() => {
      update(s => {
        if (s.status === 'connecting') {
          reject(new Error('Timeout: tidak bisa terhubung ke server'));
          return { ...s, status: 'error', error: 'Timeout koneksi' };
        }
        return s;
      });
    }, 20000);
  }

  function _cleanup() {
    if (peerInstance) {
      peerInstance.destroy();
      peerInstance = null;
    }
  }

  function onIncomingConnection(callback) {
    incomingCallback = callback;
  }

  function destroy() {
    incomingCallback = null;
    _cleanup();
    set({
      peer: null,
      peerId: null,
      roomCode: null,
      status: 'disconnected',
      connections: [],
      error: null,
      deviceName: ''
    });
  }

  return {
    subscribe, init, initAsReceiver, connectTo, connectToRoom,
    onIncomingConnection, destroy, getDeviceName, setDeviceName,
    generateRoomCode
  };
}

export const peerManager = createPeerManager();
