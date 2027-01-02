import Peer from 'peerjs';

const ROOM_PREFIX = 'nyalur-direct-v1-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function createPeerManager() {
  let state = { peer:null, peerId:null, roomCode:null, status:'disconnected', connections:[], incomingDiagnostics:null, error:null, deviceName:'' };
  const listeners = new Set();
  let peerInstance = null;
  let incomingCallback = null;

  function notify() { listeners.forEach(fn => fn({...state})); }
  function update(patch) { state = {...state, ...patch}; notify(); }
  function subscribe(fn) { listeners.add(fn); fn({...state}); return () => listeners.delete(fn); }

  function getDeviceName() {
    const stored = localStorage.getItem('nyalur-device-name');
    if (stored) return stored;
    const ua = navigator.userAgent;
    let name='Perangkat';
    if (/Android/i.test(ua)) name='HP-Android'; else if (/iPhone/i.test(ua)) name='iPhone'; else if (/iPad/i.test(ua)) name='iPad'; else if (/Mac/i.test(ua)) name='Mac'; else if (/Windows/i.test(ua)) name='PC-Windows'; else if (/Linux/i.test(ua)) name='PC-Linux';
    name += '-' + Math.random().toString(36).substring(2,6).toUpperCase();
    localStorage.setItem('nyalur-device-name', name); return name;
  }
  function setDeviceName(name) { const trimmed=(name||'').trim().substring(0,20); if(trimmed){localStorage.setItem('nyalur-device-name',trimmed); update({deviceName:trimmed});} }
  function generateRoomCode(){let code=''; for(let i=0;i<4;i++) code+=CODE_CHARS.charAt(Math.floor(Math.random()*CODE_CHARS.length)); return code;}
  // Mode direct P2P saja. STUN hanya membantu menemukan kandidat jaringan;
  // tidak meneruskan file dan tidak menyediakan jalur relay.
  const peerConfig={
    debug:2,
    config:{
      // Keep Google STUN and add Cloudflare as an independent fallback.
      // No TURN: file traffic remains direct P2P only.
      iceServers:[
        {urls:'stun:stun.l.google.com:19302'},
        {urls:'stun:stun.cloudflare.com:3478'}
      ]
    }
  };

  function installSignalDiagnostics(peer,role){
    if(!peer||peer.__nyalurSignalDiagnostics)return;
    peer.__nyalurSignalDiagnostics=true;
    const counts={role,outCandidate:0,inCandidate:0,outAnswer:0,inAnswer:0,outOffer:0,inOffer:0};
    const publish=()=>update({signalDiagnostics:{...counts}});
    const socket=peer.socket;
    if(socket&&typeof socket.send==='function'){
      const originalSend=socket.send.bind(socket);
      socket.send=function(message){
        if(message&&message.type==='CANDIDATE')counts.outCandidate++;
        if(message&&message.type==='ANSWER')counts.outAnswer++;
        if(message&&message.type==='OFFER')counts.outOffer++;
        publish();
        return originalSend(message);
      };
    }
    if(typeof peer._handleMessage==='function'){
      const originalHandle=peer._handleMessage.bind(peer);
      peer._handleMessage=function(message){
        if(message&&message.type==='CANDIDATE')counts.inCandidate++;
        if(message&&message.type==='ANSWER')counts.inAnswer++;
        if(message&&message.type==='OFFER')counts.inOffer++;
        publish();
        return originalHandle(message);
      };
    }
    publish();
  }

  function cleanup(){if(peerInstance){try{peerInstance.destroy();}catch{} peerInstance=null;}}
  function init(){return new Promise((resolve,reject)=>{cleanup(); const deviceName=getDeviceName(); update({status:'connecting',error:null,deviceName,roomCode:null}); peerInstance=new Peer(peerConfig); bindEvents(peerInstance,resolve,reject);});}
  function initAsReceiver(retries=3){return new Promise((resolve,reject)=>{cleanup(); const deviceName=getDeviceName(); const roomCode=generateRoomCode(); const peerId=ROOM_PREFIX+roomCode; update({status:'connecting',error:null,deviceName,roomCode}); peerInstance=new Peer(peerId,peerConfig);
    peerInstance.on('open',id=>{installSignalDiagnostics(peerInstance,'receiver');update({peer:peerInstance,peerId:id,roomCode,status:'connected'});resolve({peerId:id,roomCode});});
    peerInstance.on('error',err=>{if(err.type==='unavailable-id'&&retries>0){cleanup();initAsReceiver(retries-1).then(resolve).catch(reject);return;} update({status:'error',error:err.message||String(err)});reject(err);});
    peerInstance.on('disconnected',()=>{update({status:'disconnected'});if(peerInstance&&!peerInstance.destroyed)setTimeout(()=>{try{peerInstance.reconnect();}catch{}},3000);});
    peerInstance.on('connection',conn=>{
      const pc=conn.peerConnection;
      const diagnostic={phase:'permintaan masuk diterima',ice:'menunggu',gathering:'menunggu',signaling:'menunggu',localCandidates:0,remoteCandidates:0};
      const publish=()=>update({incomingDiagnostics:{...diagnostic}});
      publish();
      if(pc){
        const refresh=()=>{
          diagnostic.ice=pc.iceConnectionState||'unknown';
          diagnostic.gathering=pc.iceGatheringState||'unknown';
          diagnostic.signaling=pc.signalingState||'unknown';
          publish();
        };
        pc.addEventListener('iceconnectionstatechange',refresh);
        pc.addEventListener('icegatheringstatechange',refresh);
        pc.addEventListener('signalingstatechange',refresh);
        pc.addEventListener('icecandidate',event=>{
          if(event.candidate)diagnostic.localCandidates++;
          publish();
        });
        refresh();
        setTimeout(async ()=>{
          try{
            const stats=await pc.getStats();
            let local=0,remote=0;
            const pairs=[];
            let selectedPairId=null;
            stats.forEach(report=>{
              if(report.type==='local-candidate')local++;
              if(report.type==='remote-candidate')remote++;
              if(report.type==='transport'&&report.selectedCandidatePairId)selectedPairId=report.selectedCandidatePairId;
            });
            stats.forEach(report=>{
              if(report.type==='candidate-pair'){
                const lc=stats.get(report.localCandidateId);
                const rc=stats.get(report.remoteCandidateId);
                pairs.push((report.id===selectedPairId?'SELECTED ':'')+(report.state||'?')+
                  (report.nominated?' nominated':'')+': '+(lc?.candidateType||'?')+'/'+(lc?.protocol||'?')+
                  ' → '+(rc?.candidateType||'?')+'/'+(rc?.protocol||'?')+
                  ' req '+(report.requestsSent??'?')+'/resp '+(report.responsesReceived??'?')+
                  '/bytes '+(report.bytesSent??0)+'/'+(report.bytesReceived??0)+
                  (report.currentRoundTripTime?' rtt '+Math.round(report.currentRoundTripTime*1000)+'ms':''));
              }
            });
            diagnostic.localCandidates=Math.max(diagnostic.localCandidates,local);
            diagnostic.remoteCandidates=remote;
            diagnostic.pairs=pairs.join('; ')||'0';
            diagnostic.selectedPair=selectedPairId||'none';
            diagnostic.phase='statistik penerima setelah 12 detik';
            refresh();
          }catch(error){
            diagnostic.phase='gagal membaca statistik: '+(error?.message||'unknown');
            publish();
          }
        },12000);
      }else{
        diagnostic.phase='permintaan masuk, peerConnection belum tersedia';
        publish();
      }
      conn.on('open',()=>{
        diagnostic.phase='data channel terbuka';
        publish();
        update({connections:[...state.connections,conn]});
        if(incomingCallback)incomingCallback(conn);
      });
      conn.on('iceStateChanged',ice=>{
        diagnostic.ice=ice||'unknown';
        diagnostic.phase='event iceStateChanged';
        publish();
      });
      conn.on('error',err=>{
        diagnostic.phase='error: '+(err?.type||err?.message||'unknown');
        publish();
      });
      conn.on('close',()=>{
        diagnostic.phase='koneksi ditutup';
        publish();
      });
    });
    setTimeout(()=>{if(state.status==='connecting'){const e=new Error('Timeout: tidak bisa terhubung ke server');update({status:'error',error:'Timeout koneksi'});reject(e);}},20000);
  });}
  function bindEvents(peer,resolve,reject){
    peer.on('open',id=>{installSignalDiagnostics(peer,'sender');update({peer,peerId:id,status:'connected'});resolve(id);});
    peer.on('error',err=>{update({status:'error',error:err.message||String(err)});reject(err);});
    peer.on('disconnected',()=>{update({status:'disconnected'});if(peerInstance&&!peerInstance.destroyed)setTimeout(()=>{try{peerInstance.reconnect();}catch{}},3000);});
    peer.on('connection',conn=>{conn.on('open',()=>{update({connections:[...state.connections,conn]});if(incomingCallback)incomingCallback(conn);});});
    setTimeout(()=>{if(state.status==='connecting'){const e=new Error('Timeout: tidak bisa terhubung ke server');update({status:'error',error:'Timeout koneksi'});reject(e);}},20000);
  }
  function connectToRoom(code){return connectTo(ROOM_PREFIX+code.toUpperCase().trim());}
  function connectTo(remotePeerId){
    if(!peerInstance)throw new Error('Peer belum diinisialisasi');
    const conn=peerInstance.connect(remotePeerId,{reliable:true,serialization:'binary'});
    return new Promise((resolve,reject)=>{
      let settled=false;
      const detach=()=>{
        clearTimeout(timeout);
        conn.off('open',onOpen);
        conn.off('error',onConnectionError);
        conn.off('close',onClose);
        if(peerInstance)peerInstance.off('error',onPeerError);
      };
      const fail=err=>{
        if(settled)return;
        settled=true;
        detach();
        try{conn.close();}catch{}
        reject(err);
      };
      const onOpen=()=>{
        if(settled)return;
        settled=true;
        detach();
        update({connections:[...state.connections,conn]});
        resolve(conn);
      };
      const onConnectionError=err=>{
        const kind=err&&err.type?err.type:'unknown';
        if(kind==='peer-unavailable'){
          fail(new Error('Kode room tidak ditemukan atau ruang penerima sudah ditutup. Buat kode baru di perangkat penerima.'));
        }else{
          fail(new Error('Koneksi WebRTC gagal ('+kind+'). Periksa jaringan kedua perangkat lalu coba lagi.'));
        }
      };
      const onPeerError=err=>{
        const kind=err&&err.type?err.type:'unknown';
        if(kind==='network'||kind==='socket-error'||kind==='server-error'){
          fail(new Error('Koneksi ke server penghubung terputus ('+kind+'). Periksa internet kedua perangkat.'));
        }
      };
      const onClose=()=>fail(new Error('Koneksi ditutup sebelum berhasil terbentuk.'));
      const timeout=setTimeout(async ()=>{
        const pc=conn.peerConnection;
        const iceState=pc&&pc.iceConnectionState?pc.iceConnectionState:'unknown';
        const gatheringState=pc&&pc.iceGatheringState?pc.iceGatheringState:'unknown';
        const signalingState=pc&&pc.signalingState?pc.signalingState:'unknown';
        let candidateInfo='statistik kandidat tidak tersedia';
        try{
          if(pc&&pc.getStats){
            const stats=await pc.getStats();
            const localTypes=[];
            const remoteTypes=[];
            const pairStates=[];
            let selectedPairId=null;
            stats.forEach(report=>{
              if(report.type==='local-candidate'){
                localTypes.push((report.candidateType||'unknown')+'/'+(report.protocol||'?'));
              }else if(report.type==='remote-candidate'){
                remoteTypes.push((report.candidateType||'unknown')+'/'+(report.protocol||'?'));
              }else if(report.type==='transport'&&report.selectedCandidatePairId){
                selectedPairId=report.selectedCandidatePairId;
              }
            });
            stats.forEach(report=>{
              if(report.type==='candidate-pair'){
                const local=stats.get(report.localCandidateId);
                const remote=stats.get(report.remoteCandidateId);
                const selected=report.id===selectedPairId||report.selected===true;
                pairStates.push(
                  (selected?'SELECTED ':'')+(report.state||'unknown')+
                  (report.nominated?' nominated':'')+
                  ': '+(local?.candidateType||'?')+'/'+(local?.protocol||'?')+
                  ' → '+(remote?.candidateType||'?')+'/'+(remote?.protocol||'?')+
                  ' req '+(report.requestsSent??'?')+
                  '/resp '+(report.responsesReceived??'?')+
                  '/bytes '+(report.bytesSent??0)+'/'+(report.bytesReceived??0)+
                  (report.currentRoundTripTime?' rtt '+Math.round(report.currentRoundTripTime*1000)+'ms':'')+
                  (local?.address?' ['+local.address+']':'')+
                  (remote?.address?' → ['+remote.address+']':'')
                );
              }
            });
            candidateInfo='lokal ['+(localTypes.join(', ')||'0')+
              ']; remote ['+(remoteTypes.join(', ')||'0')+
              ']; pasangan ['+(pairStates.join('; ')||'0')+
              ']; selectedPairId '+(selectedPairId||'none');
          }
        }catch(error){
          candidateInfo='gagal membaca statistik ICE: '+(error?.message||'unknown');
        }
        fail(new Error(
          'Direct P2P gagal setelah 30 detik. ICE: '+iceState+
          '; gathering: '+gatheringState+
          '; signaling: '+signalingState+
          '; kandidat: '+candidateInfo+
          '. signaling kirim kandidat '+(state.signalDiagnostics?.outCandidate??'?')+
          '; terima kandidat '+(state.signalDiagnostics?.inCandidate??'?')+
          '; terima answer '+(state.signalDiagnostics?.inAnswer??'?')+
          '. TURN nonaktif. Kirim tangkapan layar pesan ini untuk diagnosis.'
        ));
      },30000);
      conn.on('open',onOpen);
      conn.on('error',onConnectionError);
      conn.on('close',onClose);
      peerInstance.on('error',onPeerError);
    });
  }
  function onIncomingConnection(cb){incomingCallback=cb;}
  function destroy(){incomingCallback=null;cleanup();state={peer:null,peerId:null,roomCode:null,status:'disconnected',connections:[],error:null,deviceName:''};notify();}
  return {subscribe,init,initAsReceiver,connectTo,connectToRoom,onIncomingConnection,destroy,getDeviceName,setDeviceName,generateRoomCode};
}
export const peerManager=createPeerManager();
