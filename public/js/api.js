// ==========================================
// HTTP API Client, SSE Notification Stream & Web Push
// ==========================================

import { API, state, $, show, hide, isMobile, publicVapidKey } from './state.js';
import { playNotificationSound, urlBase64ToUint8Array, showToast } from './utils.js';
import {
  appendMessageToChat,
  scrollMessagesToBottom,
  handleTypingEvent,
  handleUserStatusChange,
  handleReactionEvent,
  handleMessagesRead,
} from './ui/chat.js';
import {
  loadConversationList,
  updateSidebarRow,
  updateSidebarPreviewAfterDeletion,
  updateBadgeFromCache,
  loadNotificationCount,
  showSidebar,
} from './ui/sidebar.js';
import { hideGroupInfoButton } from './ui/modals.js';

export async function api(path, options = {}) {
  const res = await fetch(API + path, {
    credentials: 'include',
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

// Попытка автоматического входа при загрузке

// ---- Notifications (SSE) ----
export function startNotificationStream() {
  if (state.eventSource) {
    state.eventSource.close();
    state.eventSource = null;
  }
  
  if (!state.currentUser) return;
  
  const url = `${API}/api/notifications/stream`;
  state.eventSource = new EventSource(url, { withCredentials: true });
  
  state.eventSource.onmessage = (e) => {
    try {
      const data = JSON.parse(e.data);
      if (data.type === 'new_message') {
        const convId = data.conversationId;
        const message = data.message;

        if (message.sender_id === state.currentUser.id) {
          message.read = false;
        }

        if (convId !== state.currentConversationId) {
          state.unreadByConvo[convId] = (state.unreadByConvo[convId] || 0) + 1;
          playNotificationSound(convId);
        }

        if (state.currentConversationId === convId && message) {
          appendMessageToChat(message);
          updateSidebarRow(convId, message.body);
        } else {
          updateSidebarRow(convId, message ? message.body : null);
        }
      }else if (data.type === 'messages_read') {
        handleMessagesRead(data);
      }else if (data.type === 'typing') {
        handleTypingEvent(data);
      }else if (data.type === 'reaction') {
        handleReactionEvent(data);
      }else if (data.type === 'user_status') {
        handleUserStatusChange(data);
      }else if (data.type === 'new_group') {
        loadConversationList();
      } else if (data.type === 'added_to_group') {
        loadConversationList();
      } else if (data.type === 'new_dm') {
        loadConversationList();
      } else if (data.type === 'message_deleted') {
        if (state.currentConversationId === data.conversationId) {
          const msgElement = document.querySelector(`.message[data-message-id="${data.messageId}"]`);
          if (msgElement) {
            msgElement.remove();
            updateSidebarPreviewAfterDeletion(data.conversationId);
          }
        }
      } else if (data.type === 'kicked_from_group') {
        state.conversationListCache = state.conversationListCache.filter(c => c.id !== data.conversationId);
        if (state.currentConversationId === data.conversationId) {
          state.currentConversationId = null;
          state.currentConversationIsGroup = false;
          const chatPlaceholder = $('chat-placeholder');
          const chatActive = $('chat-active');
          if (chatPlaceholder) show(chatPlaceholder);
          if (chatActive) hide(chatActive);
          document.querySelectorAll('.dm-item').forEach(el => {
            el.classList.remove('active');
          });
          hideGroupInfoButton();
          if (isMobile()) {
            showSidebar();
          }
        }
        loadConversationList();
        showToast('Вас удалили из группы', 'info');
      } else if (data.type === 'member_removed') {
        loadConversationList();
      } else if (data.type === 'group_deleted') {
        state.conversationListCache = state.conversationListCache.filter(c => c.id !== data.conversationId);
        if (state.currentConversationId === data.conversationId) {
          state.currentConversationId = null;
          state.currentConversationIsGroup = false;
          const chatPlaceholder = $('chat-placeholder');
          const chatActive = $('chat-active');
          if (chatPlaceholder) show(chatPlaceholder);
          if (chatActive) hide(chatActive);
          document.querySelectorAll('.dm-item').forEach(el => {
            el.classList.remove('active');
          });
          hideGroupInfoButton();
          if (isMobile()) {
            showSidebar();
          }
        }
        loadConversationList();
        showToast('Группа удалена', 'info');
      } 
    } catch (_) {}
  };
  
  state.eventSource.onerror = () => {
    // Auto-reconnect
  };
}


export function stopNotificationStream() {
  if (state.eventSource) {
    state.eventSource.close();
    state.eventSource = null;
  }
}


export async function subscribeUserToPush() {
  if (!publicVapidKey) {
    console.warn('VAPID public key missing, push notifications disabled');
    return;
  }
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicVapidKey)
  });

  await api('/api/push/subscribe', {
    method: 'POST',
    body: JSON.stringify({ subscription })
  });
}

// Helper to convert VAPID key

