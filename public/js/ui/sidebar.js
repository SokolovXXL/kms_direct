// ==========================================
// Sidebar, Conversation List & Unread Badges
// ==========================================

import { state, $, show, hide, isMobile } from '../state.js';
import { api } from '../api.js';
import { escapeHtml, formatLastSeen, truncate, showToast } from '../utils.js';
import {
  loadMessages,
  updateChatHeaderStatus,
  clearReplyTo,
  adjustChatMessagesPadding,
  updateChatMessagesPaddingBottom,
  scrollMessagesToBottom,
  showTypingIndicator,
} from './chat.js';
import { showGroupInfoButton, hideGroupInfoButton } from './modals.js';

export function showSidebar() {
  const layout = document.querySelector('.layout');
  if (!layout) return;
  
  layout.classList.remove('chat-open');
  
  if (isMobile()) {
    state.currentConversationId = null;
  }
}

export function showChat() {
  const layout = document.querySelector('.layout');
  if (!layout) return;
  
  layout.classList.add('chat-open');
}


export function updateSidebarPreviewAfterDeletion(convId) {
  if (convId === state.currentConversationId) {
    const messages = document.querySelectorAll('#messages-list .message');
    let previewText = 'No messages yet';
    if (messages.length > 0) {
      const lastMsg = messages[messages.length - 1];
      const fileContent = lastMsg.querySelector('.message-file-content');
      if (fileContent) {
        const fileNameEl = fileContent.querySelector('.file-name');
        const fileName = fileNameEl ? fileNameEl.textContent : 'File';
        previewText = `📎 ${fileName}`;
      } else {
        const bodyEl = lastMsg.querySelector('.message-body');
        previewText = bodyEl ? bodyEl.textContent.substring(0, 50) : 'No messages yet';
      }
    }
    updateSidebarRow(convId, previewText);
  } else {
    loadConversationList();
  }
}


export function updateBadgeFromCache() {
  const total = Object.values(state.unreadByConvo).reduce((a, b) => a + b, 0);
  document.title = total > 0 ? `(${total}) Messenger` : 'Messenger';
}

export async function loadNotificationCount() {
  if (!state.currentUser) return;
  
  try {
    const byConvo = await api('/api/notifications');
    state.unreadByConvo = byConvo;
    updateBadgeFromCache();
  } catch (_) {}
}


export function updateSidebarRow(convId, lastMessageText) {
  const btn = document.querySelector(`.dm-item[data-id="${convId}"]`);
  if (!btn) return;
  
  const preview = btn.querySelector('.dm-preview');
  if (preview) {
    let displayText = lastMessageText;
    if (typeof displayText !== 'string') displayText = '';
    
    if (displayText.startsWith('{')) {
      try {
        const fileData = JSON.parse(displayText);
        if (fileData.type === 'file') {
          displayText = `📎 ${fileData.name || 'File'}`;
        } else if (fileData.type === 'gallery') {
          displayText = `📷 Галерея (${fileData.files.length} файлов)`;
        } else if (fileData.type === 'composite') {
          if (fileData.text) {
            displayText = fileData.text;
          } else {
            displayText = `📎 ${fileData.files.length} файлов`;
          }
        }
      } catch (e) {
        // ignore
      }
    }
    preview.textContent = truncate(displayText) || 'No messages yet';
  }
  
  let unreadEl = btn.querySelector('.dm-unread');
  const unread = state.unreadByConvo[convId] || 0;
  
  if (unread > 0) {
    if (!unreadEl) {
      unreadEl = document.createElement('span');
      unreadEl.className = 'dm-unread';
      btn.appendChild(unreadEl);
    }
    unreadEl.textContent = unread > 99 ? '99+' : unread;
  } else if (unreadEl) {
    unreadEl.remove();
  }
}

export function updateTypingStatusInSidebar(conversationId, displayName, isTyping) {
  const row = document.querySelector(`.dm-item[data-id="${conversationId}"] .dm-status`);
  if (!row) return;
  if (isTyping) {
    row.innerHTML = 'печатает...';
    row.classList.add('typing');
  } else {
    // Вернуть обычный статус, перезагрузив из кэша
    const conversation = state.conversationListCache.find(c => c.id === conversationId);
    if (conversation && !conversation.isGroup && conversation.otherUser) {
      if (conversation.otherUser.online) {
        row.innerHTML = '● онлайн';
        row.className = 'dm-status online';
      } else if (conversation.otherUser.last_seen) {
        row.innerHTML = `был ${formatLastSeen(conversation.otherUser.last_seen)}`;
        row.className = 'dm-status';
      }
    }
    row.classList.remove('typing');
  }
}


export function updateSidebarRowStatus(convId, online, last_seen) {
  const row = document.querySelector(`.dm-item[data-id="${convId}"] .dm-status`);
  if (!row) return;
  if (online) {
    row.innerHTML = '● онлайн';
    row.className = 'dm-status online';
  } else {
    row.innerHTML = `был ${formatLastSeen(last_seen)}`;
    row.className = 'dm-status';
  }
}

// ---- Conversations List ----
export async function loadConversationList(retryCount = 3) {
  const list = $('dm-list');
  if (!list) return;
  
  list.innerHTML = '';
  
  for (let attempt = 1; attempt <= retryCount; attempt++) {
    try {
      const [conversations, notifByConvoResp] = await Promise.all([
        api('/api/conversations'),
        api('/api/notifications')
      ]);
      
      state.unreadByConvo = notifByConvoResp;
      state.conversationListCache = conversations.map(c => ({ 
        ...c, 
        typingUserId: null,
        isChannel: c.isChannel || false
      }));

      if (conversations.length === 0) {
        list.innerHTML = '<p style="padding:1rem;color:var(--text-muted)">Нет чатов. Начните новый диалог!</p>';
        return;
      }
      
      for (const conv of conversations) {
        const unread = notifByConvoResp[conv.id] || 0;
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'dm-item' + (conv.id === state.currentConversationId ? ' active' : '');
        item.dataset.id = conv.id;
        
        let nameHtml = '';
        if (conv.isChannel) {
          nameHtml = `<span class="dm-name"><img src="/images/channel.png" alt="Channel" style="width:18px;height:18px;vertical-align:middle;"> ${escapeHtml(conv.title || 'Channel')}</span>`;
        } else if (conv.isGroup) {
          nameHtml = `<span class="dm-name"><img src="/images/group.png" alt="Group" style="width:18px;height:18px;vertical-align:middle;"> ${escapeHtml(conv.title || 'Group')}</span>`;
        } else {
          const otherUserName = conv.otherUser?.name || conv.otherUser?.username || 'Unknown';
          nameHtml = `<span class="dm-name">${escapeHtml(otherUserName)}</span>`;
        }
        let previewText = conv.lastMessage || 'No messages yet';
        let statusHtml = '';
        
        if (!conv.isGroup && conv.otherUser) {
          if (conv.typingUserId) {
            statusHtml = '<span class="dm-status typing">печатает...</span>';
          } else if (conv.otherUser.online) {
            statusHtml = '<span class="dm-status online">● онлайн</span>';
          } else if (conv.otherUser.last_seen) {
            statusHtml = `<span class="dm-status">был ${formatLastSeen(conv.otherUser.last_seen)}</span>`;
          }
        }

        if (previewText.startsWith('{')) {
          try {
            const fileData = JSON.parse(previewText);
            if (fileData.type === 'file') {
              previewText = `📎 ${fileData.name || 'File'}`;
            }
          } catch (e) {}
        }
        previewText = truncate(previewText);
        
        
        item.innerHTML = `
          <div style="flex:1;min-width:0;">
            ${nameHtml}
            <span class="dm-preview">${escapeHtml(previewText)}</span>
            ${statusHtml}
          </div>
          ${unread > 0 ? `<span class="dm-unread">${unread > 99 ? '99+' : unread}</span>` : ''}
        `;
        
        item.addEventListener('click', () => {
          selectConversation(conv.id);
          if (conv.isGroup) {
            showGroupInfoButton(conv.id, conv.title);
          } else {
            hideGroupInfoButton();
          }
          if (isMobile()) setTimeout(() => showChat(), 10);
        });
        list.appendChild(item);
      }
      updateBadgeFromCache();
      restoreLastConversation();
      return; // успех – выходим из функции
      
    } catch (err) {
      console.error(`Failed to load conversations (attempt ${attempt}/${retryCount}):`, err);
      if (attempt === retryCount) {
        list.innerHTML = '<p style="padding:1rem;color:var(--text-muted)">Не удалось загрузить чаты</p>';
      } else {
        // ждём перед следующей попыткой (экспоненциальная задержка)
        await new Promise(r => setTimeout(r, 1000 * attempt));
      }
    }
  }
}

export const loadDmList = loadConversationList;

export async function restoreLastConversation() {
  const lastConvId = localStorage.getItem('lastConversationId');
  if (lastConvId && !state.currentConversationId) {
    const exists = state.conversationListCache.some(c => c.id == lastConvId);
    if (exists) {
      selectConversation(parseInt(lastConvId, 10));
    } else {
      localStorage.removeItem('lastConversationId');
    }
  }
}

export async function selectConversation(convId) {
  adjustChatMessagesPadding();
  clearReplyTo();
  convId = parseInt(convId, 10);
  
  state.currentConversationId = convId;
  localStorage.setItem('lastConversationId', convId);
  
  // Помечаем уведомления как прочитанные
  try {
    await api('/api/notifications/read', { 
      method: 'POST', 
      body: JSON.stringify({ conversationId: convId }) 
    });
  } catch (_) {}
  
  state.unreadByConvo[convId] = 0;
  updateBadgeFromCache();
  updateSidebarRow(convId, null);
  
  // Получаем информацию о диалоге из кэша
  let conversation = state.conversationListCache.find(c => c.id === convId);
  if (!conversation) {
    await loadConversationList();
    conversation = state.conversationListCache.find(c => c.id === convId);
  }
  
  // Определяем роль текущего пользователя (нужно для каналов)
  let userRole = 'member';
  if (conversation && conversation.participants) {
    const me = conversation.participants.find(p => p.id === state.currentUser.id);
    if (me) userRole = me.role;
  }
  window.currentUserRole = userRole; // если нужно в других местах
  
  state.currentConversationIsGroup = conversation ? conversation.isGroup : false;
  state.currentConversationIsChannel = conversation ? conversation.isChannel : false;
  
  // Управление видимостью поля ввода и кнопки звонка
  const sendForm = $('send-form');
  const btnCall = $('btn-call');
  
  if (conversation && conversation.isChannel) {
    if (userRole === 'owner' || userRole === 'admin') {
      show(sendForm);
    } else {
      hide(sendForm);
    }
    updateChatMessagesPaddingBottom(); // добавляем
    hide(btnCall);
  } else {
    show(sendForm);
    updateChatMessagesPaddingBottom(); // добавляем
    if (btnCall) {
      if (state.callActive) {
        btnCall.style.display = 'none';
      } else if (conversation) {
        btnCall.style.display = 'block';
      } else {
        btnCall.style.display = 'none';
      }
    }
  }
  
  // Обновление шапки чата
  const chatPlaceholder = $('chat-placeholder');
  const chatActive = $('chat-active');
  const chatWithName = $('chat-with-name');
  
  if (chatPlaceholder) hide(chatPlaceholder);
  if (chatActive) show(chatActive);
  
  let displayName = '';
  if (conversation) {
    if (conversation.isGroup) {
      displayName = conversation.title || 'Group';
    } else {
      displayName = conversation.otherUser?.name || conversation.otherUser?.username || '…';
    }
  }
  if (chatWithName) chatWithName.textContent = displayName;
  updateChatHeaderStatus(conversation);
  
  // Подсветка активного элемента в списке
  document.querySelectorAll('.dm-item').forEach(el => {
    el.classList.toggle('active', parseInt(el.dataset.id, 10) === convId);
  });
  
  // Восстанавливаем индикатор печати, если другой участник печатает
  const conv = state.conversationListCache.find(c => c.id === convId);
  if (conv && conv.typingUserId) {
    const typingUser = conv.isGroup 
      ? `Пользователь ${conv.typingUserId}` 
      : (conv.otherUser?.name || conv.otherUser?.username || 'Кто-то');
    showTypingIndicator(typingUser, conv);
  }

  // Загружаем сообщения
  loadMessages(convId);
  
  // Скролл вниз
  setTimeout(() => {
    state.isAtBottom = true;
    scrollMessagesToBottom();
  }, 200);
}

