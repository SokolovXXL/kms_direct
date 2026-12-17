// ==========================================
// WebRTC Audio Calls & Signaling
// ==========================================

import { API, state, $, show, hide } from '../state.js';
import { api } from '../api.js';
import { showToast } from '../utils.js';
import { selectConversation } from './sidebar.js';

// ---- CALL HANDLING ----

function findConversationByUserId(userId) {
  // Ищем личный чат с otherUser.id === userId
  return state.conversationListCache.find(c => !c.isGroup && c.otherUser?.id === userId);
}

export function initSignalingChannel() {
  if (!state.currentUser) return;
  
  if (state.signalingChannel) return;
  
  const url = `${API}/api/signaling`;
  state.signalingChannel = new EventSource(url, { withCredentials: true });
  
  state.signalingChannel.addEventListener('offer', (e) => {
    try {
      const data = JSON.parse(e.data);
      handleRemoteOffer(data);
    } catch (err) {
      console.error('Error parsing offer:', err);
    }
  });
  
  state.signalingChannel.addEventListener('answer', (e) => {
    try {
      const data = JSON.parse(e.data);
      handleRemoteAnswer(data);
    } catch (err) {
      console.error('Error parsing answer:', err);
    }
  });
  
  state.signalingChannel.addEventListener('ice-candidate', (e) => {
    try {
      const data = JSON.parse(e.data);
      handleRemoteCandidate(data);
    } catch (err) {
      console.error('Error parsing ice-candidate:', err);
    }
  });
  
  state.signalingChannel.addEventListener('call-ended', (e) => {
    try {
      const data = JSON.parse(e.data);
      endPeerConnection(data.fromUserId);
    } catch (err) {
      console.error('Error parsing call-ended:', err);
    }
  });
  
  // Новый обработчик call-rejected
  state.signalingChannel.addEventListener('call-rejected', (e) => {
    try {
      const data = JSON.parse(e.data);
      showToast(`${getRemoteName(data.fromUserId)} отклонил звонок`, 'info');
      endCall();
    } catch (err) {
      console.error('Error parsing call-rejected:', err);
    }
  });
  
  state.signalingChannel.onerror = () => {
    console.error('Signaling error');
    state.signalingChannel.close();
    state.signalingChannel = null;
    setTimeout(initSignalingChannel, 3000);
  };
}

export async function startCall() {
  if (!state.currentConversationId) return;
  if (state.callActive) return;

  try {
    state.callActive = true;
    state.currentCallConversationId = state.currentConversationId;
    showCallUI();
    initSignalingChannel();

    // Проверить поддержку getUserMedia
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Ваш браузер не поддерживает аудиозвонки.');
    }

    state.localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    const audioTrack = state.localStream.getAudioTracks()[0];
    audioTrack.onended = () => {
      endCall();
    };

    const conversation = state.conversationListCache.find(c => c.id === state.currentConversationId);
    if (!conversation) {
      throw new Error('Conversation not found');
    }

    updateCallStatus('Starting call...');
    state.currentCallId = `call_${Date.now()}`;

    if (!conversation.isGroup && conversation.otherUser) {
      await createPeerConnection(conversation.otherUser.id, true);
    }
    else if (conversation.isGroup) {
      try {
        const groupData = await api(`/api/groups/${state.currentConversationId}`);
        const members = groupData.participants;
        for (const member of members) {
          if (member.id !== state.currentUser.id) {
            await createPeerConnection(member.id, true);
          }
        }
      } catch (e) {
        console.error('Failed to get group members:', e);
        showToast('Не удалось получить список участников группы', 'error');
        await endCall();
      }
    }
    
  } catch (error) {
    console.error('Error starting call:', error);
    let message = error.message;
    if (error.name === 'NotAllowedError' || error.message.includes('Permission denied')) {
      message = 'Microphone access denied. Please allow microphone permissions in your browser.';
    } else if (error.name === 'NotFoundError') {
      message = 'No microphone found. Please connect a microphone.';
    }
    alert('Не удалось начать звонок: ' + message);
    state.callActive = false;
    state.currentCallConversationId = null;
    updateCallStatus('');
    hideCallUI();
    if (state.localStream) {
      state.localStream.getTracks().forEach(t => t.stop());
      state.localStream = null;
    }
  }
}

async function createPeerConnection(targetUserId, initiator = false) {
  try {
    if (state.peerConnections.has(targetUserId)) return;
    
    const peerConnection = new RTCPeerConnection({
      iceServers: [
        { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }
      ]
    });
    
    if (state.localStream) {
      state.localStream.getTracks().forEach(track => {
        peerConnection.addTrack(track, state.localStream);
      });
    }
    
    peerConnection.addEventListener('track', (event) => {
      console.log('Received remote track:', event.track.kind);
      state.remoteStreams.set(targetUserId, event.streams[0]);
      playRemoteStream(event.streams[0], targetUserId);
    });
    
    peerConnection.addEventListener('icecandidate', (event) => {
      if (event.candidate) {
        sendSignalingMessage('ice-candidate', {
          targetUserId,
          candidate: event.candidate,
          conversationId: state.currentCallConversationId
        });
      }
    });
    
    peerConnection.addEventListener('connectionstatechange', () => {
      console.log(`Connection state with ${targetUserId}:`, peerConnection.connectionState);
      if (peerConnection.connectionState === 'failed' || peerConnection.connectionState === 'disconnected') {
        endPeerConnection(targetUserId);
      }
    });
    
    peerConnection.addEventListener('iceconnectionstatechange', () => {
      console.log(`ICE connection state with ${targetUserId}:`, peerConnection.iceConnectionState);
    });
    
    state.peerConnections.set(targetUserId, peerConnection);
    
    if (initiator) {
      const offer = await peerConnection.createOffer();
      await peerConnection.setLocalDescription(offer);
      sendSignalingMessage('offer', {
        targetUserId,
        offer: offer,
        conversationId: state.currentCallConversationId
      });
      updateCallStatus(`Вызов ${getRemoteName(targetUserId)}...`);
    }
    
  } catch (error) {
    console.error('Error creating peer connection:', error);
  }
}

async function handleRemoteOffer(data) {
  const { fromUserId, offer, conversationId } = data;
  
  // Проверяем, относится ли звонок к текущему активному чату
  if (state.callActive) {
    if (state.currentCallConversationId && state.currentCallConversationId !== conversationId) {
      // Звонок для другого чата — отклоняем
      console.log('Call already active in another conversation, rejecting');
      sendSignalingMessage('call-rejected', { targetUserId: fromUserId, conversationId });
      return;
    }
    // Если тот же чат, продолжаем (возможно переподключение)
  }

  if (conversationId && !state.callActive) {
    (async () => {
      try {
        const groupData = await api(`/api/groups/${conversationId}`);
        const members = groupData.participants;
        for (const member of members) {
          if (member.id !== state.currentUser.id && member.id !== fromUserId) {
            if (!state.peerConnections.has(member.id)) {
              await createPeerConnection(member.id, true);
            }
          }
        }
      } catch (e) {
        console.error('Failed to mesh group call', e);
      }
    })();
  }
  
  // Если нет conversationId, пытаемся найти личный чат по fromUserId
  let targetConversationId = conversationId;
  if (!targetConversationId) {
    const conv = findConversationByUserId(fromUserId);
    if (conv) {
      targetConversationId = conv.id;
    } else {
      console.log('Incoming call from unknown user, rejecting');
      sendSignalingMessage('call-rejected', { targetUserId: fromUserId });
      return;
    }
  }
  
  // Переключаемся на нужный чат, если ещё не там
  if (state.currentConversationId !== targetConversationId) {
    await selectConversation(targetConversationId);
  }
  
  try {
    let peerConnection = state.peerConnections.get(fromUserId);
    
    if (!peerConnection) {
      if (!state.callActive) {
        if (!confirm(`${getRemoteName(fromUserId)} звонит. Принять?`)) {
          sendSignalingMessage('call-rejected', { targetUserId: fromUserId, conversationId: targetConversationId });
          return;
        }
        state.callActive = true;
        state.currentCallConversationId = targetConversationId;
        showCallUI();
        initSignalingChannel();
        
        try {
          state.localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          if (state.localStream) {
            // Добавляем треки во все существующие пиры (кроме того, с которым только что создали или получили)
            for (const [uid, pc] of state.peerConnections) {
              if (uid !== fromUserId) {
                state.localStream.getTracks().forEach(track => {
                  pc.addTrack(track, state.localStream);
                });
              }
            }
          }
        } catch (err) {
          console.error('Failed to get media for incoming call:', err);
          state.callActive = false;
          state.currentCallConversationId = null;
          hideCallUI();
          sendSignalingMessage('call-rejected', { targetUserId: fromUserId, conversationId: targetConversationId });
          return;
        }
      }
      
      await createPeerConnection(fromUserId, false);
      peerConnection = state.peerConnections.get(fromUserId);
    }
    
    await peerConnection.setRemoteDescription(new RTCSessionDescription(offer));
    const answer = await peerConnection.createAnswer();
    await peerConnection.setLocalDescription(answer);
    
    sendSignalingMessage('answer', {
      targetUserId: fromUserId,
      answer: answer,
      conversationId: targetConversationId
    });
    
    updateCallStatus('Подключено');
    
  } catch (error) {
    console.error('Error handling offer:', error);
  }
}

async function handleRemoteAnswer(data) {
  const { fromUserId, answer } = data;
  
  try {
    const peerConnection = state.peerConnections.get(fromUserId);
    if (peerConnection) {
      await peerConnection.setRemoteDescription(new RTCSessionDescription(answer));
      updateCallStatus('Подключено');
    }
  } catch (error) {
    console.error('Error handling answer:', error);
  }
}

async function handleRemoteCandidate(data) {
  const { fromUserId, candidate } = data;
  
  try {
    const peerConnection = state.peerConnections.get(fromUserId);
    if (peerConnection && candidate) {
      await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
    }
  } catch (error) {
    console.error('Error handling ICE candidate:', error);
  }
}

function sendSignalingMessage(type, data) {
  api('/api/signaling', {
    method: 'POST',
    body: JSON.stringify({
      type,
      ...data
    })
  }).catch(e => {
    console.error('Signaling error:', e);
    showToast('Ошибка отправки сигнала', 'error');
  });
}

export async function endCall() {
  state.callActive = false;
  state.currentCallConversationId = null;
  updateCallStatus('');
  hideCallUI();
  
  // Очищаем все удалённые аудиоэлементы
  state.remoteAudioElements.forEach((audio, userId) => {
    audio.pause();
    audio.srcObject = null;
    audio.remove();
  });
  state.remoteAudioElements.clear();
  
  if (state.localStream) {
    state.localStream.getTracks().forEach(t => t.stop());
    state.localStream = null;
  }
  
  state.peerConnections.forEach((pc, userId) => {
    endPeerConnection(userId);
  });
  state.peerConnections.clear();
  state.remoteStreams.clear();
  
  if (state.currentConversationId) {
    const conversation = state.conversationListCache.find(c => c.id === state.currentConversationId);
    if (!conversation) return;
    
    if (!conversation.isGroup && conversation.otherUser) {
      sendSignalingMessage('call-ended', { targetUserId: conversation.otherUser.id, conversationId: state.currentConversationId });
    } else if (conversation.isGroup) {
      try {
        const groupData = await api(`/api/groups/${state.currentConversationId}`);
        const members = groupData.participants;
        for (const member of members) {
          if (member.id !== state.currentUser.id) {
            sendSignalingMessage('call-ended', { targetUserId: member.id, conversationId: state.currentConversationId });
          }
        }
      } catch (e) {}
    }
  }
}

export function endPeerConnection(userId) {
  const pc = state.peerConnections.get(userId);
  if (pc) {
    pc.close();
    state.peerConnections.delete(userId);
  }
  state.remoteStreams.delete(userId);
  
  const audio = state.remoteAudioElements.get(userId);
  if (audio) {
    audio.pause();
    audio.srcObject = null;
    audio.remove();
    state.remoteAudioElements.delete(userId);
  }
}

function playRemoteStream(stream, userId) {
  let audio = state.remoteAudioElements.get(userId);
  if (!audio) {
    audio = document.createElement('audio');
    audio.id = `remote-audio-${userId}`;
    audio.autoplay = true;
    document.body.appendChild(audio);
    state.remoteAudioElements.set(userId, audio);
  }
  audio.srcObject = stream;
  audio.play().catch(e => {
    console.warn('Autoplay blocked, showing manual play button', e);
    // Показать кнопку "Разрешить звук" над чатом
    const btn = document.createElement('button');
    btn.textContent = '🔊 Нажмите для включения звука';
    btn.className = 'unmute-call-btn';
    btn.onclick = () => {
      audio.play();
      btn.remove();
    };
    document.querySelector('.call-status-bar')?.appendChild(btn);
  });
}

function getRemoteName(userId) {
  const conversation = state.conversationListCache.find(c => c.id === state.currentConversationId);
  if (!conversation) return 'User';
  
  if (!conversation.isGroup && conversation.otherUser) {
    return conversation.otherUser.username;
  }
  
  return 'User ' + String(userId).substring(0, 8);
}

export function updateCallStatus(status) {
  const bar = $('call-status-bar');
  const text = $('call-status-text');
  
  if (status) {
    if (bar) bar.classList.remove('hidden');
    if (text) text.textContent = status;
  } else {
    if (bar) bar.classList.add('hidden');
  }
}

export function showCallUI() {
  const btn = $('btn-call');
  const btnEnd = $('btn-end-call');
  
  if (btn) {
    btn.style.display = 'inline-block';
    btn.disabled = true;
    btn.innerHTML = '<img src="/images/call.png" alt="Call" style="width:20px; height:20px;">';
  }
  
  if (btnEnd) {
    btnEnd.style.display = 'inline-block';
  }
}

export function hideCallUI() {
  const btn = $('btn-call');
  const btnEnd = $('btn-end-call');
  const bar = $('call-status-bar');
  
  if (btn) {
    btn.style.display = 'block';
    btn.disabled = false;
    btn.innerHTML = '<img src="/images/call.png" alt="Call" style="width:20px; height:20px;">';
  }
  
  if (btnEnd) {
    btnEnd.style.display = 'none';
  }
  
  if (bar) {
    bar.classList.add('hidden');
  }
}

const btnCall = $('btn-call');
if (btnCall) {
  btnCall.addEventListener('click', async () => {
    if (state.callActive) {
      await endCall();
    } else {
      await startCall();
    }
  });
}

const btnEndCall = $('btn-end-call');
if (btnEndCall) {
  btnEndCall.addEventListener('click', async () => {
    await endCall();
  });
}

