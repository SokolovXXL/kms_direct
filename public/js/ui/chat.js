// ==========================================
// Chat Area: Messages, Replies, Typing, Context Menu, Reactions, Files & Media
// ==========================================

import {
  API,
  state,
  $,
  show,
  hide,
  isMobile,
  replyPreview,
  replySenderName,
  replyTextSpan,
  replyCancel,
  chatHeader,
  TYPING_INTERVAL,
  MAX_FILE_SIZE,
  EMOJIS,
} from '../state.js';
import { api } from '../api.js';
import {
  escapeHtml,
  formatLastSeen,
  truncate,
  formatTime,
  formatFileSize,
  getFileIcon,
  showToast,
} from '../utils.js';
import {
  updateSidebarRow,
  updateSidebarPreviewAfterDeletion,
  updateSidebarRowStatus,
  updateTypingStatusInSidebar,
} from './sidebar.js';

if (chatHeader) {
  const observer = new MutationObserver(() => adjustChatMessagesPadding());
  observer.observe(chatHeader, { childList: true, subtree: true, attributes: true });
}

// Функция для динамического отступа снизу
export function updateChatMessagesPaddingBottom() {
  const wrapper = document.getElementById('chat-messages-wrapper');
  const sendForm = document.getElementById('send-form');
  const previewList = document.getElementById('file-preview-list');
  if (!wrapper) return;

  let totalHeight = 0;
  if (sendForm && sendForm.style.display !== 'none' && sendForm.offsetHeight > 0) {
    totalHeight += sendForm.offsetHeight;
  }
  if (previewList && previewList.style.display !== 'none' && previewList.children.length > 0) {
    totalHeight += previewList.offsetHeight;
  }
  wrapper.style.paddingBottom = totalHeight + 'px';
}

// Функция для динамического отступа под заголовок
export function adjustChatMessagesPadding() {
  const header = document.getElementById('chat-header');
  const wrapper = document.getElementById('chat-messages-wrapper');
  if (header && wrapper) {
    const headerHeight = header.offsetHeight;
    // Сохраняем текущую прокрутку
    const scrollTop = wrapper.scrollTop;
    wrapper.style.paddingTop = headerHeight + 'px';
    // Восстанавливаем прокрутку, если она изменилась
    if (wrapper.scrollTop !== scrollTop) {
      wrapper.scrollTop = scrollTop;
    }
  }
}


export function createScrollDownButton() {
  if (document.querySelector('.btn-scroll-down')) return document.querySelector('.btn-scroll-down');
  
  const chatArea = $('chat-area');
  if (!chatArea) return null;
  
  const btn = document.createElement('button');
  btn.className = 'btn-scroll-down hidden';
  btn.innerHTML = '↓';
  btn.setAttribute('aria-label', 'Scroll to bottom');
  btn.addEventListener('click', () => {
    scrollMessagesToBottom();
    btn.classList.add('hidden');
  });
  chatArea.appendChild(btn);
  return btn;
}


export function renderFilePreviews() {
  if (!state.filePreviewList) return;
  state.filePreviewList.innerHTML = '';
  if (state.pendingFiles.length === 0) {
    state.filePreviewList.style.display = 'none';
    updateSendFormPosition();
    updateChatMessagesPaddingBottom(); // вызовем здесь, если превью скрыто
    return;
  }
  state.filePreviewList.style.display = 'flex';
  for (let i = 0; i < state.pendingFiles.length; i++) {
    const file = state.pendingFiles[i];
    const item = document.createElement('div');
    item.className = 'file-preview-item';
    item.dataset.index = i;

    // Создаём превью
    if (file.type.startsWith('image/')) {
      const img = document.createElement('img');
      const url = URL.createObjectURL(file);
      img.src = url;
      img.onload = () => URL.revokeObjectURL(url);
      item.appendChild(img);
    } else if (file.type.startsWith('video/')) {
      const video = document.createElement('video');
      const url = URL.createObjectURL(file);
      video.src = url;
      video.muted = true;
      video.autoplay = false;
      video.onloadeddata = () => URL.revokeObjectURL(url);
      item.appendChild(video);
    } else {
      const iconDiv = document.createElement('div');
      iconDiv.className = 'file-icon';
      iconDiv.textContent = getFileIcon(file.type);
      item.appendChild(iconDiv);
    }

    // Имя файла
    const nameSpan = document.createElement('div');
    nameSpan.className = 'file-name';
    nameSpan.textContent = file.name.length > 15 ? file.name.slice(0, 12) + '…' : file.name;
    item.appendChild(nameSpan);

    // Кнопка удаления
    const removeBtn = document.createElement('div');
    removeBtn.className = 'remove-file';
    removeBtn.textContent = '✕';
    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.pendingFiles.splice(i, 1);
      renderFilePreviews();
    });
    item.appendChild(removeBtn);

    state.filePreviewList.appendChild(item);
  }

  // После добавления всех превью обновляем позицию формы и отступ снизу
  updateSendFormPosition();
  updateChatMessagesPaddingBottom();

  // Если пользователь внизу чата, прокручиваем вниз
  const container = document.getElementById('chat-messages-wrapper');
  if (container && state.isAtBottom) {
    scrollMessagesToBottom();
  }
}

export function updateSendFormPosition() {
  const sendForm = $('send-form');
  const previewList = $('file-preview-list');
  if (!sendForm || !previewList) return;

  let previewHeight = 0;
  // Если превью отображается и содержит элементы
  if (previewList.children.length > 0 && previewList.style.display !== 'none') {
    previewHeight = previewList.offsetHeight;
  }
  sendForm.style.bottom = previewHeight + 'px';
  updateChatMessagesPaddingBottom();
}

export function showFileTypeMenu(buttonElement) {
  if (!state.fileTypeMenu) return;

  // Меню лежит внутри chat-area, у которого на мобильных есть transform.
  // Переносим его в body, чтобы position: fixed считался относительно экрана, а не контейнера.
  if (state.fileTypeMenu.parentElement !== document.body) {
    document.body.appendChild(state.fileTypeMenu);
  }

  // Снимаем старые обработчики, если меню открывали раньше.
  if (state.fileTypeMenu._closeMenuHandler) {
    document.removeEventListener('click', state.fileTypeMenu._closeMenuHandler);
    document.removeEventListener('touchstart', state.fileTypeMenu._closeMenuHandler);
    state.fileTypeMenu._closeMenuHandler = null;
  }

  // Временно показываем меню, чтобы измерить его реальные размеры
  state.fileTypeMenu.style.visibility = 'hidden';
  state.fileTypeMenu.classList.remove('hidden');
  const menuWidth = state.fileTypeMenu.offsetWidth;
  const menuHeight = state.fileTypeMenu.offsetHeight;
  state.fileTypeMenu.classList.add('hidden');
  state.fileTypeMenu.style.visibility = '';

  const safeMenuWidth = menuWidth || 180;
  const safeMenuHeight = menuHeight || 100;

  const buttonRect = buttonElement.getBoundingClientRect();
  const margin = 10;

  // Горизонтальное центрирование с учётом границ экрана
  let left = buttonRect.left + (buttonRect.width / 2) - (safeMenuWidth / 2);
  left = Math.max(margin, Math.min(window.innerWidth - safeMenuWidth - margin, left));

  // Вертикальное позиционирование: сначала пытаемся открыть вниз, если не хватает места — вверх
  let top;
  const spaceBelow = window.innerHeight - buttonRect.bottom;
  if (spaceBelow >= safeMenuHeight + margin) {
    top = buttonRect.bottom + 5;
  } else {
    top = buttonRect.top - safeMenuHeight - 5;
    if (top < margin) top = margin;
  }

  state.fileTypeMenu.style.left = left + 'px';
  state.fileTypeMenu.style.top = top + 'px';
  state.fileTypeMenu.classList.remove('hidden');

  // Корректировка позиции после фактического отображения (на случай изменения размеров)
  requestAnimationFrame(() => {
    const finalRect = state.fileTypeMenu.getBoundingClientRect();
    let finalTop = finalRect.top;
    if (finalTop < margin) {
      finalTop = margin;
      state.fileTypeMenu.style.top = finalTop + 'px';
    } else if (finalRect.bottom > window.innerHeight - margin) {
      finalTop = window.innerHeight - finalRect.height - margin;
      if (finalTop < margin) finalTop = margin;
      state.fileTypeMenu.style.top = finalTop + 'px';
    }
  });

  // Закрытие при клике вне меню (для мобильных добавляем touchstart)
  const closeMenu = (e) => {
    if (!state.fileTypeMenu.contains(e.target) && !buttonElement.contains(e.target)) {
      state.fileTypeMenu.classList.add('hidden');
      document.removeEventListener('click', closeMenu);
      document.removeEventListener('touchstart', closeMenu);
      state.fileTypeMenu._closeMenuHandler = null;
    }
  };
  state.fileTypeMenu._closeMenuHandler = closeMenu;
  setTimeout(() => {
    document.addEventListener('click', closeMenu);
    document.addEventListener('touchstart', closeMenu);
  }, 0);
}

export function setupScrollListener() {
  const container = $('chat-messages-wrapper');
  if (!container) return;
  
  container.addEventListener('scroll', () => {
    const bottom = container.scrollHeight - container.scrollTop - container.clientHeight <= 5;
    state.isAtBottom = bottom;
    
    if (bottom) {
      if (state.scrollDownBtn) state.scrollDownBtn.classList.add('hidden');
    } else {
      if (state.scrollDownBtn && $('messages-list').children.length > 0) {
        state.scrollDownBtn.classList.remove('hidden');
      }
    }
  });
}


export function setReplyTo(messageElement) {
  const messageId = messageElement.dataset.messageId;
  if (!messageId) return;

  // Ищем имя отправителя
  const senderNameEl = messageElement.querySelector('.message-sender');
  const senderName = senderNameEl ? senderNameEl.textContent.trim() : 'Unknown';

  // Текст или имя файла
  let text = '';
  const bodyEl = messageElement.querySelector('.message-body');
  const fileEl = messageElement.querySelector('.message-file-content');
  if (bodyEl) {
    text = bodyEl.textContent.trim().substring(0, 100);
  } else if (fileEl) {
    const fileNameEl = fileEl.querySelector('.file-name');
    text = fileNameEl ? `📎 ${fileNameEl.textContent.trim()}` : 'Файл';
  } else {
    text = 'Сообщение';
  }

  state.currentReplyTo = { id: messageId, text, senderName };
  renderReplyPreview();
}

export function renderReplyPreview() {
  if (!replyPreview) return;
  if (state.currentReplyTo) {
    replySenderName.textContent = state.currentReplyTo.senderName;
    replyTextSpan.textContent = state.currentReplyTo.text;
    replyPreview.classList.remove('hidden');
  } else {
    replyPreview.classList.add('hidden');
  }
}

export function clearReplyTo() {
  state.currentReplyTo = null;
  renderReplyPreview();
}


export function scrollToMessage(messageId) {
  const element = document.querySelector(`.message[data-message-id="${messageId}"]`);
  if (element) {
    element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    element.style.backgroundColor = 'rgba(99,102,241,0.2)';
    setTimeout(() => {
      element.style.backgroundColor = '';
    }, 2000);
  } else {
    // Сообщение может быть не загружено, но по идее оно есть
    console.warn('Message not found', messageId);
  }
}

// ---- Создание элемента сообщения ----
export function createMessageElement(message, isGroup, currentUserId) {
  const messageDiv = document.createElement('div');
  messageDiv.className = 'message ' + (message.sender_id === currentUserId ? 'mine' : 'theirs');
  messageDiv.dataset.messageId = message.id;

  const contentDiv = document.createElement('div');
  contentDiv.className = 'message-content';

  if (message.reply_to) {
    const replyBlock = document.createElement('div');
    replyBlock.className = 'message-reply-preview';
    replyBlock.dataset.replyId = message.reply_to.id;
    let replyText = message.reply_to.body || '';
    // Если тело ответа — JSON с файлом, преобразуем в читаемый вид
    if (replyText.startsWith('{')) {
      try {
        const parsed = JSON.parse(replyText);
        if (parsed.type === 'file') {
          replyText = `📎 ${parsed.name || 'Файл'}`;
        } else if (parsed.type === 'gallery') {
          replyText = `📷 Галерея (${parsed.files?.length || 0} фото/видео)`;
        } else if (parsed.type === 'composite') {
          if (parsed.text) {
            replyText = parsed.text;
          } else {
            replyText = `📎 ${parsed.files?.length || 0} файлов`;
          }
        }
      } catch (_) {}
    }
    if (replyText.length > 100) replyText = replyText.slice(0, 97) + '…';
    replyBlock.innerHTML = `
      <span class="reply-icon">↩️</span>
      <strong>${escapeHtml(message.reply_to.senderName)}</strong>
      <span>${escapeHtml(replyText)}</span>
    `;
    replyBlock.addEventListener('click', (e) => {
      e.stopPropagation();
      scrollToMessage(message.reply_to.id);
    });
    contentDiv.appendChild(replyBlock);
  }

  if (isGroup && message.sender_id !== currentUserId) {
    const nameSpan = document.createElement('div');
    nameSpan.className = 'message-sender';
    nameSpan.textContent = message.sender_username || 'Unknown';
    contentDiv.appendChild(nameSpan);
  }

    // Проверка на файл или составное сообщение
  let isFile = false;
  let fileData = null;
  if (message.body && message.body.startsWith('{')) {
    try {
      fileData = JSON.parse(message.body);
      if (fileData.type === 'file' || fileData.type === 'gallery' || fileData.type === 'composite') {
        isFile = true;
      }
    } catch (e) {}
  }

  if (isFile && fileData) {
    messageDiv.dataset.fileBody = message.body;
    if (fileData.type === 'composite') {
      // Текст
      if (fileData.text) {
        const textDiv = document.createElement('div');
        textDiv.className = 'message-body';
        textDiv.textContent = fileData.text;
        contentDiv.appendChild(textDiv);
      }
      // Файлы (галерея)
      if (fileData.files && fileData.files.length) {
        renderGallery(contentDiv, fileData.files);
      }
    } else if (fileData.type === 'gallery') {
      renderGallery(contentDiv, fileData.files);
      contentDiv.classList.add('gallery-message-container');
    } else if (fileData.type === 'file') {
      renderFileMessage(contentDiv, fileData, messageDiv);
    }
  } else {
    const bodyDiv = document.createElement('div');
    bodyDiv.className = 'message-body';
    bodyDiv.textContent = message.body;
    contentDiv.appendChild(bodyDiv);
  }

  // Реакции (отображаемые под сообщением)
  if (message.reactions && message.reactions.length > 0) {
    const reactionsBar = document.createElement('div');
    reactionsBar.className = 'message-reactions';
    message.reactions.forEach(r => {
      const span = document.createElement('span');
      span.className = 'reaction' + (r.me ? ' me' : '');
      span.dataset.emoji = r.emoji;
      span.innerHTML = `<img src="/images/emojis/${r.emoji}.png" alt="${r.emoji}" class="reaction-emoji"> <span class="reaction-count">${r.count}</span>`;
      reactionsBar.appendChild(span);
    });
    contentDiv.appendChild(reactionsBar);
  }

  // Мета-информация (дата)
  const metaDiv = document.createElement('div');
  metaDiv.className = 'message-meta';
  metaDiv.textContent = new Date(message.created_at).toLocaleString();
  contentDiv.appendChild(metaDiv);

  if (message.sender_id === currentUserId && message.read === false) {
    const indicator = document.createElement('span');
    indicator.className = 'message-read-indicator';
    indicator.setAttribute('aria-label', 'Не прочитано');
    contentDiv.appendChild(indicator);
  }
  messageDiv.appendChild(contentDiv);
  return messageDiv;
}

export function appendMessageToChat(message) {
  const list = $('messages-list');
  if (!list) return;

  if (document.querySelector(`.message[data-message-id="${message.id}"]`)) return;

  const container = $('chat-messages-wrapper');
  const wasAtBottom = container.scrollHeight - container.scrollTop - container.clientHeight <= 20;

  const messageDiv = createMessageElement(message, state.currentConversationIsGroup, state.currentUser.id);
  list.appendChild(messageDiv);

  requestAnimationFrame(() => {
    if (wasAtBottom) {
      container.scrollTop = container.scrollHeight;
      if (state.scrollDownBtn) state.scrollDownBtn.classList.add('hidden');
    } else {
      if (state.scrollDownBtn) state.scrollDownBtn.classList.remove('hidden');
    }
  });
}

export function scrollMessagesToBottom() {
  const container = $('chat-messages-wrapper');
  if (!container) return;

  container.scrollTop = container.scrollHeight;
  state.isAtBottom = true;

  if (state.scrollDownBtn) state.scrollDownBtn.classList.add('hidden');
}


// ---- istyping ----

export function handleTypingEvent(data) {
  const { conversationId, userId, action } = data;
  const conversation = state.conversationListCache.find(c => c.id === conversationId);
  if (!conversation) return;

  // Обновляем кэш
  if (action === 'start') {
    conversation.typingUserId = userId;
  } else {
    conversation.typingUserId = null;
  }

  // Определяем отображаемое имя
  let displayName = 'Кто-то';
  if (!conversation.isGroup && conversation.otherUser?.id === userId) {
    displayName = conversation.otherUser.name || conversation.otherUser.username;
  } else if (conversation.isGroup) {
    displayName = `Пользователь ${userId}`;
  }

  const isCurrent = (conversationId === state.currentConversationId);

  if (action === 'start') {
    // Сбрасываем старый таймер
    if (state.typingTimeouts[userId]) clearTimeout(state.typingTimeouts[userId]);

    if (isCurrent) {
      showTypingIndicator(displayName, conversation);
    } else {
      updateTypingStatusInSidebar(conversationId, displayName, true);
    }

    // Автоматически снимаем через 5 секунд (на случай, если stop не пришёл)
    state.typingTimeouts[userId] = setTimeout(() => {
      handleTypingEvent({ ...data, action: 'stop' });
    }, 5000);
  } else { // stop
    if (state.typingTimeouts[userId]) {
      clearTimeout(state.typingTimeouts[userId]);
      delete state.typingTimeouts[userId];
    }
    if (isCurrent) {
      hideTypingIndicator(conversation);
    } else {
      updateTypingStatusInSidebar(conversationId, displayName, false);
    }
  }
}

export function showTypingIndicator(displayName, conversation) {
  const statusEl = $('#chat-status');
  if (!statusEl) return;
  if (!conversation.isGroup) {
    statusEl.textContent = 'печатает...';
    statusEl.style.color = 'var(--accent)';
  } else {
    statusEl.textContent = `${displayName} печатает...`;
    statusEl.style.color = 'var(--accent)';
  }
}

function hideTypingIndicator(conversation) {
  const statusEl = $('#chat-status');
  if (!statusEl) return;
  // Восстанавливаем обычный статус онлайн/был
  updateChatHeaderStatus(conversation);
}


export function updateChatHeaderStatus(conversation) {
  const statusEl = $('#chat-status');
  if (!statusEl) return;
  if (!conversation) return;
  if (conversation.isGroup) {
    statusEl.textContent = ''; // Для группы можно показать количество участников или ничего
  } else if (conversation.otherUser) {
    if (conversation.otherUser.online) {
      statusEl.textContent = 'онлайн';
      statusEl.style.color = 'var(--success)';
    } else if (conversation.otherUser.last_seen) {
      statusEl.textContent = `был ${formatLastSeen(conversation.otherUser.last_seen)}`;
      statusEl.style.color = 'var(--text-muted)';
    } else {
      statusEl.textContent = '';
    }
  }
}

export function handleUserStatusChange(data) {
  const { userId, online, last_seen } = data;

  for (const conv of state.conversationListCache) {
    if (!conv.isGroup && conv.otherUser?.id === userId) {
      conv.otherUser.online = online;
      if (!online && last_seen) {
        conv.otherUser.last_seen = last_seen;
      }
      // Если пользователь вышел из сети, он не может печатать
      if (!online && conv.typingUserId === userId) {
        conv.typingUserId = null;
      }
      // Обновляем строку в списке
      updateSidebarRowStatus(conv.id, online, last_seen);
      // Если это текущий открытый чат – обновляем шапку
      if (state.currentConversationId === conv.id) {
        updateChatHeaderStatus(conv);
      }
      break;
    }
  }
}



function sendTyping(action) {
  if (!state.currentConversationId) return;
  fetch(API + '/api/typing', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ conversationId: state.currentConversationId, action })
  }).catch(e => console.error('Failed to send typing:', e));
}

const messageInput = $('#message-input');
if (messageInput) {
  messageInput.addEventListener('input', () => {
    const now = Date.now();
    const hasText = messageInput.value.trim().length > 0;

    if (hasText) {
      // Отправляем start при начале печати, если не отправляли недавно
      if (now - state.lastTypingSent > TYPING_INTERVAL) {
        sendTyping('start');
        state.lastTypingSent = now;
      }
      // Сбрасываем таймер на отправку stop
      if (state.typingTimeout) clearTimeout(state.typingTimeout);
      state.typingTimeout = setTimeout(() => {
        if (messageInput.value.trim().length === 0) {
          sendTyping('stop');
          state.lastTypingSent = 0;
        } else {
          // Если через 3 секунды всё ещё есть текст, отправим ещё start (поддержание)
          sendTyping('start');
          state.lastTypingSent = Date.now();
          state.typingTimeout = setTimeout(() => {
            if (messageInput.value.trim().length === 0) {
              sendTyping('stop');
              state.lastTypingSent = 0;
            }
          }, TYPING_INTERVAL);
        }
      }, 2000); // ждём 2 секунды после последнего ввода перед stop
    } else {
      // Поле пусто – отправляем stop
      if (state.typingTimeout) clearTimeout(state.typingTimeout);
      state.typingTimeout = null;
      sendTyping('stop');
      state.lastTypingSent = 0;
    }
  });

  // При отправке формы – stop
  const sendForm = $('#send-form');
  if (sendForm) {
    sendForm.addEventListener('submit', () => {
      if (state.typingTimeout) clearTimeout(state.typingTimeout);
      state.typingTimeout = null;
      sendTyping('stop');
      state.lastTypingSent = 0;
    });
  }
}



export function initContextMenu() {
  state.contextMenu = document.getElementById('message-context-menu');
  if (!state.contextMenu) return;

  const actionsContainer = state.contextMenu.querySelector('.context-menu-actions');
  const deleteItem = actionsContainer.querySelector('[data-action="delete"]');
  const replyItem = document.createElement('div');
  replyItem.className = 'context-menu-item';
  replyItem.dataset.action = 'reply';
  replyItem.textContent = 'Ответить';
  actionsContainer.insertBefore(replyItem, deleteItem);

  // Пункт "Скачать"
  const downloadItem = document.createElement('div');
  downloadItem.className = 'context-menu-item';
  downloadItem.dataset.action = 'download';
  downloadItem.textContent = 'Скачать';
  actionsContainer.insertBefore(downloadItem, deleteItem);

  // Закрытие по клику вне меню
  document.addEventListener('click', (e) => {
    if (!state.contextMenu.classList.contains('hidden') && 
        !state.contextMenu.contains(e.target) && 
        !e.target.closest('.message')) {
      hideContextMenu();
    }
  });

  // Закрытие по прокрутке
  const messagesWrapper = document.getElementById('chat-messages-wrapper');
  if (messagesWrapper) {
    messagesWrapper.addEventListener('scroll', () => {
      hideContextMenu();
    });
  }

  // Закрытие по Escape
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      hideContextMenu();
    }
  });

  // Обработка кликов по пунктам меню
  state.contextMenu.addEventListener('click', async (e) => {
    const actionItem = e.target.closest('.context-menu-item');
    if (!actionItem || !state.currentContextMessage) return;
    const action = actionItem.dataset.action;
    if (action === 'copy') {
      await copyMessageContent(state.currentContextMessage);
    } else if (action === 'delete') {
      deleteMessage(state.currentContextMessage);
    } else if (action === 'reply') {
      setReplyTo(state.currentContextMessage);
      hideContextMenu();
    } else if (action === 'download') {
      downloadMedia(state.currentContextMessage);
      hideContextMenu();
    } else if (action === 'react') {
      e.preventDefault();
      e.stopPropagation();
      const message = state.currentContextMessage;
      hideContextMenu();
      if (message) {
        const rect = message.getBoundingClientRect();
        showEmojiPicker(message, rect.right, rect.top);
      }
    }
    hideContextMenu();
  });
}

export function showContextMenu(messageElement, clickX, clickY) {
  if (!state.contextMenu) return;

  state.currentContextMessage = messageElement;

  // Показываем или скрываем пункт "Удалить" в зависимости от того, своё ли сообщение
  const deleteItem = state.contextMenu.querySelector('[data-action="delete"]');
  if (deleteItem) {
    if (messageElement.classList.contains('mine')) {
      deleteItem.style.display = 'block';
    } else {
      deleteItem.style.display = 'none';
    }
  }
  const downloadItem = state.contextMenu.querySelector('[data-action="download"]');
  if (downloadItem) {
    if (messageElement.dataset.fileBody) {
      try {
        const parsed = JSON.parse(messageElement.dataset.fileBody);
        let hasUrl = false;
        if (parsed.url) hasUrl = true;
        else if (parsed.files && parsed.files.length > 0) hasUrl = true;
        downloadItem.style.display = hasUrl ? 'block' : 'none';
      } catch (e) {
        downloadItem.style.display = 'none';
      }
    } else {
      downloadItem.style.display = 'none';
    }
  }
  const menuWidth = state.contextMenu.offsetWidth || 180;
  const menuHeight = state.contextMenu.offsetHeight || 100;
  
  let left = clickX;
  let top = clickY;

  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  if (left + menuWidth > viewportWidth - 10) {
    left = viewportWidth - menuWidth - 10;
  }
  if (top + menuHeight > viewportHeight - 10) {
    top = viewportHeight - menuHeight - 10;
  }

  state.contextMenu.style.left = left + 'px';
  state.contextMenu.style.top = top + 'px';

  const arrow = state.contextMenu.querySelector('.context-menu-arrow');
  if (arrow) {
    const arrowLeft = clickX - left;
    arrow.style.left = Math.min(Math.max(arrowLeft - 6, 10), menuWidth - 20) + 'px';
  }

  const reactionsContainer = state.contextMenu.querySelector('.context-menu-reactions');
  if (reactionsContainer) {
    reactionsContainer.innerHTML = '';
    EMOJIS.forEach(emoji => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'reaction-menu-btn';
      btn.dataset.emoji = emoji.code;
      btn.innerHTML = `<img src="/images/emojis/${emoji.img}" alt="${emoji.code}" class="emoji-img">`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const messageId = state.currentContextMessage.dataset.messageId;
        toggleReaction(messageId, emoji.code);
        hideContextMenu();
      });
      reactionsContainer.appendChild(btn);
    });
  }

  state.contextMenu.classList.remove('hidden'); 
}


function downloadMedia(messageElement) {
  try {
    const body = messageElement.dataset.fileBody;
    if (!body) return;
    const data = JSON.parse(body);

    // Функция-помощник для скачивания одного файла
    const downloadFile = (file) => {
      const url = file.downloadUrl || file.url;
      if (url) window.open(url, '_blank');
    };

    // Обработка галереи (несколько медиафайлов)
    if (data.type === 'gallery' && data.files && data.files.length) {
      const count = data.files.length;
      if (confirm(`Скачать ${count} файл(ов)? Каждый файл откроется в новой вкладке.`)) {
        data.files.forEach(downloadFile);
      }
      return;
    }

    // Обработка составного сообщения (текст + файлы)
    if (data.type === 'composite' && data.files && data.files.length) {
      const count = data.files.length;
      if (confirm(`Скачать ${count} вложенных файл(ов)? Каждый файл откроется в новой вкладке.`)) {
        data.files.forEach(downloadFile);
      }
      return;
    }

    // Одиночный файл
    let downloadUrl = null;
    if (data.url) {
      downloadUrl = data.downloadUrl || data.url;
    } else if (data.files && data.files.length > 0) {
      downloadUrl = data.files[0].downloadUrl || data.files[0].url;
    }
    if (downloadUrl) {
      window.open(downloadUrl, '_blank');
    }
  } catch (e) {
    console.error('Download media error:', e);
    showToast('Ошибка при скачивании', 'error');
  }
}

async function copyMessageContent(messageElement) {
  const img = messageElement.querySelector('img');
  if (img) {
    try {
      const response = await fetch(img.src);
      const blob = await response.blob();
      await navigator.clipboard.write([
        new ClipboardItem({ [blob.type]: blob })
      ]);
      showToast('Изображение скопировано', 'info');
    } catch (err) {
      showToast('Не удалось скопировать изображение', 'error');
    }
    return;
  }
  // остальная логика копирования текста / имени файла
  const bodyEl = messageElement.querySelector('.message-body');
  if (bodyEl) {
    navigator.clipboard.writeText(bodyEl.textContent).then(() => {
      showToast('Скопировано', 'info');
    }).catch(() => {
      showToast('Не удалось скопировать', 'error');
    });
    return;
  }
  const fileNameEl = messageElement.querySelector('.file-name');
  if (fileNameEl) {
    navigator.clipboard.writeText(fileNameEl.textContent).then(() => {
      showToast('Скопировано', 'info');
    }).catch(() => {
      showToast('Не удалось скопировать', 'error');
    });
  }
}

export function hideContextMenu() {
  if (state.contextMenu) {
    state.contextMenu.classList.add('hidden');
    state.currentContextMessage = null;
  }
}

export async function deleteMessage(messageElement) {
  if (!confirm('Удалить это сообщение?')) return;

  const messageId = messageElement.dataset.messageId;
  if (!messageId) return;

  try {
    await api(`/api/messages/${messageId}`, { method: 'DELETE' });
    messageElement.style.opacity = '0';
    messageElement.style.transform = 'translateX(-10px)';
    messageElement.style.transition = 'all 0.3s';

    setTimeout(() => {
      if (messageElement.parentNode) {
        messageElement.remove();
        updateSidebarPreviewAfterDeletion(state.currentConversationId);
      }
    }, 300);
  } catch (err) {
    alert('Ошибка удаления: ' + err.message);
  }
}

// Переменные для долгого нажатия (мобильные)

function clearLongPress() {
  if (state.longPressTimer) {
    clearTimeout(state.longPressTimer);
    state.longPressTimer = null;
  }
  state.longPressTarget = null;
}

export function showContextMenuAt(message, clientX, clientY) {
  if (state.contextMenu && !state.contextMenu.classList.contains('hidden') && state.currentContextMessage === message) {
    hideContextMenu();
    return;
  }
  showContextMenu(message, clientX, clientY);
}


function showEmojiPicker(messageEl, x, y) {
  const picker = document.getElementById('emoji-picker');
  if (!picker) return;

  state.currentReactionMessage = messageEl;

  // Заполняем панель кнопками эмодзи
  const content = picker.querySelector('.emoji-picker-content');
  content.innerHTML = '';
  EMOJIS.forEach(e => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'emoji-btn';
    btn.dataset.emoji = e.code;
    btn.innerHTML = `<img src="/images/emojis/${e.img}" alt="${e.code}" class="emoji-img">`;
    btn.addEventListener('click', () => {
      const messageId = messageEl.dataset.messageId;
      toggleReaction(messageId, e.code);
      hideEmojiPicker();
    });
    content.appendChild(btn);
  });

  // Показываем панель, чтобы измерить её размеры
  picker.style.visibility = 'hidden';
  picker.classList.remove('hidden');
  
  const pickerWidth = picker.offsetWidth;
  const pickerHeight = picker.offsetHeight;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  // Корректируем позицию, чтобы панель не выходила за края
  if (x + pickerWidth > viewportWidth - 10) {
    x = viewportWidth - pickerWidth - 10;
  }
  if (y + pickerHeight > viewportHeight - 10) {
    y = viewportHeight - pickerHeight - 10;
  }
  if (x < 10) x = 10;
  if (y < 10) y = 10;

  picker.style.left = x + 'px';
  picker.style.top = y + 'px';
  picker.style.visibility = 'visible';

  // Закрытие по клику вне панели
  setTimeout(() => {
    document.addEventListener('click', outsideClickHandler);
  }, 0);
}

function hideEmojiPicker() {
  const picker = document.getElementById('emoji-picker');
  if (picker) picker.classList.add('hidden');
  document.removeEventListener('click', outsideClickHandler);
  state.currentReactionMessage = null;
}

function outsideClickHandler(e) {
  const picker = document.getElementById('emoji-picker');
  if (picker && !picker.contains(e.target)) {
    hideEmojiPicker();
  }
}

async function toggleReaction(messageId, emoji) {
  try {
    await api(`/api/messages/${messageId}/reactions`, {
      method: 'POST',
      body: JSON.stringify({ emoji })
    });
    // Optimistic update is handled by SSE, but we can also update locally
  } catch (err) {
    console.error('Failed to toggle reaction:', err);
    showToast('Ошибка при добавлении реакции', 'error');
  }
}


export function handleReactionEvent(data) {
  const { messageId, userId, emoji, action } = data;
  const messageEl = document.querySelector(`.message[data-message-id="${messageId}"]`);
  if (!messageEl) return;

  // Находим контейнер содержимого сообщения
  const contentDiv = messageEl.querySelector('.message-content');
  if (!contentDiv) return;

  let reactionsBar = contentDiv.querySelector('.message-reactions');
  if (!reactionsBar) {
    reactionsBar = document.createElement('div');
    reactionsBar.className = 'message-reactions';
    // Вставляем перед мета-информацией, если она есть, иначе в конец
    const meta = contentDiv.querySelector('.message-meta');
    if (meta) {
      contentDiv.insertBefore(reactionsBar, meta);
    } else {
      contentDiv.appendChild(reactionsBar);
    }
  }

  // Поиск или создание элемента для данного эмодзи
  let reactionItem = Array.from(reactionsBar.children).find(
    item => item.dataset.emoji === emoji
  );

  if (action === 'add') {
    if (!reactionItem) {
      reactionItem = document.createElement('span');
      reactionItem.className = 'reaction';
      reactionItem.dataset.emoji = emoji;
      reactionItem.innerHTML = `<img src="/images/emojis/${emoji}.png" alt="${emoji}" class="reaction-emoji"> <span class="reaction-count">1</span>`;
      if (userId === state.currentUser.id) reactionItem.classList.add('me');
      reactionsBar.appendChild(reactionItem);
    } else {
      const countSpan = reactionItem.querySelector('.reaction-count');
      const count = parseInt(countSpan.textContent, 10) + 1;
      countSpan.textContent = count;
      if (userId === state.currentUser.id) reactionItem.classList.add('me');
    }
  } else if (action === 'remove') {
    if (reactionItem) {
      const countSpan = reactionItem.querySelector('.reaction-count');
      const count = parseInt(countSpan.textContent, 10) - 1;
      if (count <= 0) {
        reactionItem.remove();
      } else {
        countSpan.textContent = count;
        if (userId === state.currentUser.id) reactionItem.classList.remove('me');
      }
    }
  }

  // Если после удаления реакций блок остался пустым – убираем его
  if (reactionsBar.children.length === 0) reactionsBar.remove();
}

export function handleMessagesRead(data) {
  const { conversationId, messageIds } = data;
  // Если это текущий открытый чат
  if (state.currentConversationId === conversationId) {
    messageIds.forEach(msgId => {
      const msgEl = document.querySelector(`.message[data-message-id="${msgId}"]`);
      if (msgEl && msgEl.classList.contains('mine')) {
        const indicator = msgEl.querySelector('.message-read-indicator');
        if (indicator) indicator.remove();
      }
    });
  }
}

export async function loadMessages(convId) {
  const list = $('messages-list');
  if (!list) return;
  
  list.innerHTML = '';
  
  try {
    const messages = await api(`/api/conversations/${convId}/messages`);
    
    for (const msg of messages) {
      const messageDiv = createMessageElement(msg, state.currentConversationIsGroup, state.currentUser.id);
      list.appendChild(messageDiv);
    }
    
    const container = $('chat-messages-wrapper');
    const shouldScroll = container.scrollHeight - container.scrollTop - container.clientHeight <= 20;
    if (shouldScroll) {
      requestAnimationFrame(() => {
        scrollMessagesToBottom();
      });
    }
  } catch (err) {
    console.error('Failed to load messages:', err);
    list.innerHTML = '<p style="color:var(--text-muted)">Не удалось загрузить сообщения</p>';
  }
}

// Отправка сообщений
const sendForm = $('send-form');
if (sendForm) {
  sendForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (window._sendingMessage) return;
    window._sendingMessage = true;
    if (!state.currentConversationId) return;

    const input = $('message-input');
    if (!input) return;

    const body = input.value.trim();
    const files = state.pendingFiles.splice(0);
    const replyToId = state.currentReplyTo ? state.currentReplyTo.id : null;

    renderFilePreviews();

    // Если есть и текст, и файлы → составное сообщение
    if (body && files.length) {
      try {
        await sendCompositeMessage(body, files, replyToId);
        input.value = '';
        input.focus();
        clearReplyTo();
      } catch (err) {
        alert('Ошибка при отправке: ' + err.message);
        state.pendingFiles.unshift(...files);
        renderFilePreviews();
        input.value = body;
      }
    }
    // Только файлы (галерея или одиночные файлы)
    else if (files.length) {
      const mediaFiles = files.filter(isMediaFile);
      const otherFiles = files.filter(f => !isMediaFile(f));

      if (mediaFiles.length >= 2 && mediaFiles.length <= 10 && otherFiles.length === 0) {
        try {
          await sendGallery(mediaFiles, replyToId);
          clearReplyTo();
        } catch (err) {
          alert('Ошибка при отправке галереи: ' + err.message);
          state.pendingFiles.unshift(...mediaFiles);
          renderFilePreviews();
        }
      } else {
        for (const file of files) {
          try {
            await sendFileWithProgress(file, state.currentConversationId, replyToId);
            clearReplyTo();
          } catch (err) {
            alert('Ошибка при отправке файла: ' + err.message);
            state.pendingFiles.unshift(file);
            renderFilePreviews();
          }
        }
      }
    }
    // Только текст
    else if (body) {
      try {
        const msg = await api(`/api/conversations/${state.currentConversationId}/messages`, {
          method: 'POST',
          body: JSON.stringify({ body, replyToId }),
        });
        if (!state.currentConversationIsGroup) msg.read = false;
        appendMessageToChat(msg);
        input.value = '';
        input.focus();
        updateSidebarRow(state.currentConversationId, body);
        const conversation = state.conversationListCache.find(c => c.id === state.currentConversationId);
        if (conversation) conversation.lastMessage = body;
        clearReplyTo();
      } catch (err) {
        input.value = body;
        alert('Ошибка отправки сообщения: ' + err.message);
      }
    }
    window._sendingMessage = false;
    requestAnimationFrame(() => scrollMessagesToBottom());
  });
}

export async function sendFileWithProgress(file, conversationId, replyToId) {
  return new Promise((resolve, reject) => {
    const progressId = `upload-${Date.now()}-${Math.random()}`;
    showUploadProgress(file, progressId);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', API + '/api/upload', true);
    xhr.withCredentials = true;

    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable) {
        const percent = (e.loaded / e.total) * 100;
        updateUploadProgress(progressId, percent, e.loaded, e.total);
      }
    });

    xhr.addEventListener('load', async () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const fileData = JSON.parse(xhr.responseText);
          removeUploadProgress(progressId);

          const fileMessage = {
            type: 'file',
            url: fileData.url,
            downloadUrl: fileData.downloadUrl,
            name: fileData.name,
            mime: fileData.type,
            size: file.size
          };

          const msg = await api(`/api/conversations/${conversationId}/messages`, {
            method: 'POST',
            body: JSON.stringify({ body: JSON.stringify(fileMessage), replyToId }),
          });

          if (!state.currentConversationIsGroup) {
            msg.read = false;
          }
          appendMessageToChat(msg);
          updateSidebarRow(conversationId, `📎 ${file.name}`);
          resolve();
        } catch (err) {
          removeUploadProgress(progressId);
          reject(err);
        }
      } else {
        removeUploadProgress(progressId);
        reject(new Error('Upload failed'));
      }
    });

    xhr.addEventListener('error', () => {
      removeUploadProgress(progressId);
      reject(new Error('Network error'));
    });

    const formData = new FormData();
    formData.append('file', file);
    xhr.send(formData);
  });
}


const fileLabel = document.getElementById('file-label');
const fileInput = document.getElementById('file-input');

// Загрузка всех файлов с прогрессом
async function uploadFiles(files, onProgress) {
  const uploaded = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const fileData = await uploadFile(file); // существующая функция
    uploaded.push(fileData);
    if (onProgress) onProgress(i + 1, files.length);
  }
  return uploaded;
}

// Прогресс для составного сообщения
function showCompositeProgress(progressId, completed, total) {
  const messagesList = $('messages-list');
  if (!messagesList) return;
  const progressDiv = document.createElement('div');
  progressDiv.id = progressId;
  progressDiv.className = 'message system';
  progressDiv.innerHTML = `
    <div class="file-upload-progress">
      <div class="file-name">📤 Отправка (${completed}/${total})</div>
      <div class="progress-bar-container">
        <div class="progress-bar" style="width: ${(completed/total)*100}%"></div>
      </div>
    </div>
  `;
  messagesList.appendChild(progressDiv);
  scrollMessagesToBottom();
}
function updateCompositeProgress(progressId, completed, total) {
  const progressDiv = $(progressId);
  if (!progressDiv) return;
  const bar = progressDiv.querySelector('.progress-bar');
  const nameSpan = progressDiv.querySelector('.file-name');
  if (bar) bar.style.width = `${(completed/total)*100}%`;
  if (nameSpan) nameSpan.textContent = `📤 Отправка (${completed}/${total})`;
}
function removeCompositeProgress(progressId) {
  const progressDiv = $(progressId);
  if (progressDiv) progressDiv.remove();
}

// Отправка составного сообщения (текст + файлы)
async function sendCompositeMessage(text, files, replyToId) {
  const total = files.length;
  const progressId = `composite-${Date.now()}-${Math.random()}`;
  let completed = 0;

  showCompositeProgress(progressId, completed, total);

  try {
    const uploadedFiles = await uploadFiles(files, (done, total) => {
      completed = done;
      updateCompositeProgress(progressId, completed, total);
    });

    removeCompositeProgress(progressId);

    const compositeBody = {
      type: 'composite',
      text: text,
      files: uploadedFiles
    };
    const msg = await api(`/api/conversations/${state.currentConversationId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ body: JSON.stringify(compositeBody), replyToId }),
    });

    if (!state.currentConversationIsGroup) msg.read = false;
    appendMessageToChat(msg);
    updateSidebarRow(state.currentConversationId, text ? text : `📎 ${files.length} файлов`);
    return msg;
  } catch (err) {
    removeCompositeProgress(progressId); // обязательно убираем прогресс при ошибке
    throw err;
  }
}

if (fileLabel && fileInput) {
  fileLabel.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    showFileTypeMenu(fileLabel);
  });

  // Обработчики для кнопок меню
  const mediaBtn = document.querySelector('#file-type-menu button[data-type="media"]');
  const allBtn = document.querySelector('#file-type-menu button[data-type="all"]');
  const hideFileTypeMenu = () => {
    state.fileTypeMenu.classList.add('hidden');
    if (state.fileTypeMenu._closeMenuHandler) {
      document.removeEventListener('click', state.fileTypeMenu._closeMenuHandler);
      document.removeEventListener('touchstart', state.fileTypeMenu._closeMenuHandler);
      state.fileTypeMenu._closeMenuHandler = null;
    }
  };

  if (mediaBtn) {
    mediaBtn.addEventListener('click', () => {
      fileInput.accept = 'image/*,video/*';
      fileInput.multiple = true;
      hideFileTypeMenu();
      fileInput.click();
    });

  }
  if (allBtn) {
    allBtn.addEventListener('click', () => {
      fileInput.accept = '*/*';
      fileInput.multiple = false;
      hideFileTypeMenu();
      fileInput.click();
    });
  }

  fileInput.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files);
    if (files.length === 0) return;

    // Если выбрано больше 10 медиафайлов — предупреждение
    const mediaFiles = files.filter(isMediaFile);
    if (mediaFiles.length > 10) {
      alert('Нельзя отправить более 10 фото/видео одновременно');
      e.target.value = '';
      return;
    }

    for (const file of files) {
      if (file.size > MAX_FILE_SIZE) {
        alert(`Файл "${file.name}" слишком большой (макс ${MAX_FILE_SIZE / 1024 / 1024} MB)`);
        continue;
      }
      state.pendingFiles.push(file);
    }

    renderFilePreviews();
    e.target.value = '';
  });
}

window.clearSelectedFiles = function() {
  state.pendingFiles = [];
  renderFilePreviews();
};

function showUploadProgress(file, progressId) {
  const messagesList = $('messages-list');
  if (!messagesList) return;

  const progressDiv = document.createElement('div');
  progressDiv.id = progressId;
  progressDiv.className = 'message system'; // используем класс system вместо theirs для визуального отличия
  progressDiv.innerHTML = `
    <div class="file-upload-progress">
      <div class="file-name">📤 Загрузка: ${escapeHtml(file.name)}</div>
      <div class="progress-bar-container">
        <div class="progress-bar" style="width: 0%"></div>
      </div>
      <div class="progress-stats">0% • 0 B / ${formatFileSize(file.size)}</div>
    </div>
  `;
  
  messagesList.appendChild(progressDiv);
  scrollMessagesToBottom();
}

function updateUploadProgress(progressId, percent, loaded, total) {
  const progressDiv = $(progressId);
  if (!progressDiv) return;

  const bar = progressDiv.querySelector('.progress-bar');
  const stats = progressDiv.querySelector('.progress-stats');
  
  if (bar) {
    bar.style.width = percent + '%';
  }
  
  if (stats) {
    stats.textContent = `${Math.round(percent)}% • ${formatFileSize(loaded)} / ${formatFileSize(total)}`;
  }
  
  const container = $('chat-messages-wrapper');
  if (container && container.scrollHeight - container.scrollTop - container.clientHeight <= 30) {
    container.scrollTop = container.scrollHeight;
  }
}

function removeUploadProgress(progressId) {
  const progressDiv = $(progressId);
  if (progressDiv) {
    setTimeout(() => {
      if (progressDiv.parentNode) {
        progressDiv.remove();
      }
    }, 500);
  }
}

export function renderFileMessage(container, fileData, messageDiv) {
  if (fileData.type === 'gallery') {
    renderGallery(container, fileData.files).catch(err => {
      console.error('Gallery render error:', err);
      const errorDiv = document.createElement('div');
      errorDiv.textContent = '⚠️ Ошибка загрузки галереи';
      errorDiv.style.color = 'var(--danger)';
      container.appendChild(errorDiv);
    });
    return;
  }
  if (!fileData.url) {
    console.warn('File URL is missing');
    const errorDiv = document.createElement('div');
    errorDiv.textContent = '[File error: missing URL]';
    container.appendChild(errorDiv);
    return;
  }

  const isImage = fileData.mime && fileData.mime.startsWith('image/');
  const isVideo = fileData.mime && fileData.mime.startsWith('video/');
  const isAudio = fileData.mime && fileData.mime.startsWith('audio/');

  // --- Обработка изображений, видео и аудио (без дополнительной обёртки, только медиа) ---
  if (isImage || isVideo || isAudio) {
    const mediaContainer = document.createElement('div');
    mediaContainer.className = 'media-message';

    if (isImage) {
      const img = document.createElement('img');
      img.src = fileData.url;
      img.alt = fileData.name || 'Image';
      img.loading = 'lazy';
      img.style.maxWidth = '100%';
      img.style.maxHeight = '300px';
      img.style.borderRadius = '8px';
      img.style.cursor = 'pointer';
      img.onerror = () => {
        img.style.display = 'none';
        const errorSpan = document.createElement('span');
        errorSpan.textContent = '⚠️ Не удалось загрузить изображение';
        errorSpan.style.color = 'var(--danger)';
        errorSpan.style.fontSize = '0.9rem';
        mediaContainer.appendChild(errorSpan);
        console.error('Failed to load image:', fileData.url);
      };
      img.addEventListener('click', () => openFullscreen(fileData.url, fileData.mime));
      mediaContainer.appendChild(img);
    } else if (isVideo) {
      const video = document.createElement('video');
      video.src = fileData.url;
      video.controls = true;
      video.preload = 'metadata';
      video.style.maxWidth = '100%';
      video.style.maxHeight = '300px';
      video.style.borderRadius = '8px';
      video.onerror = () => {
        video.style.display = 'none';
        const errorSpan = document.createElement('span');
        errorSpan.textContent = '⚠️ Не удалось загрузить видео';
        errorSpan.style.color = 'var(--danger)';
        errorSpan.style.fontSize = '0.9rem';
        mediaContainer.appendChild(errorSpan);
        console.error('Failed to load video:', fileData.url);
      };
      video.addEventListener('click', () => openFullscreen(fileData.url, fileData.mime));
      mediaContainer.appendChild(video);
    } else if (isAudio) {
        messageDiv.classList.add('message-audio');

        const audio = document.createElement('audio');
        audio.src = fileData.url;
        audio.preload = 'metadata';

        const customPlayer = document.createElement('div');
        customPlayer.className = 'custom-audio-player';

        const playBtn = document.createElement('button');
        playBtn.className = 'audio-play-btn';
        playBtn.innerHTML = '<img src="/images/play.png" alt="Play" style="width:16px; height:16px;">';
        playBtn.setAttribute('aria-label', 'Play');

        const timeCurrent = document.createElement('span');
        timeCurrent.className = 'audio-time-current';
        timeCurrent.textContent = '0:00';

        const progressContainer = document.createElement('div');
        progressContainer.className = 'audio-progress-container';

        const progressBar = document.createElement('div');
        progressBar.className = 'audio-progress-bar';
        progressBar.style.width = '0%';

        const progressThumb = document.createElement('div');
        progressThumb.className = 'audio-progress-thumb';

        let isDragging = false;
        const onMouseMove = (e) => {
            if (!isDragging) return;
            e.preventDefault();
            const rect = progressContainer.getBoundingClientRect();
            let x = e.clientX - rect.left;
            x = Math.max(0, Math.min(rect.width, x));
            const percent = x / rect.width;
            if (audio.duration) {
                audio.currentTime = percent * audio.duration;
            }
        };

        const onMouseUp = () => {
            if (isDragging) {
                isDragging = false;
                document.removeEventListener('mousemove', onMouseMove);
                document.removeEventListener('mouseup', onMouseUp);
            }
        };

        progressThumb.addEventListener('mousedown', (e) => {
            e.preventDefault();
            isDragging = true;
            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp);
        });

        progressContainer.appendChild(progressBar);
        progressContainer.appendChild(progressThumb);

        const timeTotal = document.createElement('span');
        timeTotal.className = 'audio-time-total';
        timeTotal.textContent = '0:00';

        const downloadBtn = document.createElement('button');
        downloadBtn.className = 'audio-download-btn';
        downloadBtn.innerHTML = '<img src="/images/download.png" alt="Download" style="width:16px; height:16px;">';
        downloadBtn.setAttribute('aria-label', 'Download');
        downloadBtn.onclick = (e) => {
          e.stopPropagation();
          window.open(fileData.downloadUrl || fileData.url, '_blank');
        };

        customPlayer.appendChild(playBtn);
        customPlayer.appendChild(timeCurrent);
        customPlayer.appendChild(progressContainer);
        customPlayer.appendChild(timeTotal);
        customPlayer.appendChild(downloadBtn);

        mediaContainer.appendChild(customPlayer);
        mediaContainer.appendChild(audio);

        // Логика
        audio.addEventListener('loadedmetadata', () => {
            timeTotal.textContent = formatTime(audio.duration);
        });

        audio.addEventListener('timeupdate', () => {
            if (!isDragging) {
                const percent = (audio.currentTime / audio.duration) * 100 || 0;
                progressBar.style.width = percent + '%';
                progressThumb.style.left = percent + '%';
                timeCurrent.textContent = formatTime(audio.currentTime);
            }
        });

        playBtn.addEventListener('click', () => {
            if (audio.paused) {
                audio.play();
                playBtn.innerHTML = '<img src="/images/pause.png" alt="Group info" style="width:20px; height:20px;">';
            } else {
                audio.pause();
                playBtn.innerHTML = '<img src="/images/play.png" alt="Play" style="width:16px; height:16px;">';
            }
        });

        audio.addEventListener('ended', () => {
            playBtn.innerHTML = '<img src="/images/play.png" alt="Play" style="width:16px; height:16px;">';
            progressBar.style.width = '0%';
            progressThumb.style.left = '0%';
            timeCurrent.textContent = '0:00';
        });

        // Перемотка по клику на прогресс-бар
        progressContainer.addEventListener('click', (e) => {
            const rect = progressContainer.getBoundingClientRect();
            const clickX = e.clientX - rect.left;
            const width = rect.width;
            const percent = Math.max(0, Math.min(1, clickX / width));
            if (audio.duration) {
                audio.currentTime = percent * audio.duration;
            }
        });

        audio.onerror = () => {
            customPlayer.innerHTML = '⚠️ Не удалось загрузить аудио';
            customPlayer.style.color = 'var(--danger)';
        };
    }

    container.appendChild(mediaContainer);
    return; // Завершаем, чтобы не создавать стандартную обёртку
  }

  // --- Остальные файлы (документы, архивы и т.д.) ---
  const fileDiv = document.createElement('div');
  fileDiv.className = 'message-file-content';

  // Иконка файла (слева)
  const iconSpan = document.createElement('span');
  iconSpan.className = 'file-icon';
  const iconImg = document.createElement('img');
  iconImg.src = '/images/file.png';
  iconImg.alt = 'File';
  iconImg.style.width = '32px';
  iconImg.style.height = '32px';
  iconSpan.appendChild(iconImg);

  // Название файла
  const nameDiv = document.createElement('div');
  nameDiv.className = 'file-name';
  nameDiv.textContent = fileData.name || 'Unnamed file';

  // Круглая кнопка «Открыть»
  const openBtn = document.createElement('button');
  openBtn.className = 'file-open-btn';
  const openImg = document.createElement('img');
  openImg.src = '/images/open.png';
  openImg.alt = 'Open';
  openImg.style.width = '20px';
  openImg.style.height = '20px';
  openBtn.appendChild(openImg);
  openBtn.onclick = (e) => {
    e.stopPropagation();
    window.open(fileData.downloadUrl || fileData.url, '_blank');
  };

  fileDiv.appendChild(iconSpan);
  fileDiv.appendChild(nameDiv);
  fileDiv.appendChild(openBtn);
  container.appendChild(fileDiv);
}

// Вспомогательные функции для получения размеров
function getImageDimensions(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({ width: img.width, height: img.height });
    };
    img.onerror = reject;
    img.src = url;
  });
}

function getVideoDimensions(url) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      URL.revokeObjectURL(video.src);
      resolve({ width: video.videoWidth, height: video.videoHeight });
    };
    video.onerror = reject;
    video.src = url;
  });
}

// Рендеринг одиночного медиа (как в обычном сообщении)
function renderSingleMedia(container, file) {
  const mediaContainer = document.createElement('div');
  mediaContainer.className = 'media-message';

  const mime = file.mime || file.type;
  if (mime.startsWith('image/')) {
    const img = document.createElement('img');
    img.src = file.url;
    img.alt = file.name || 'Image';
    img.loading = 'lazy';
    img.style.maxWidth = '100%';
    img.style.maxHeight = '300px';
    img.style.borderRadius = '8px';
    img.style.cursor = 'pointer';
    img.onerror = () => {
      img.style.display = 'none';
      const errorSpan = document.createElement('span');
      errorSpan.textContent = '⚠️ Не удалось загрузить изображение';
      errorSpan.style.color = 'var(--danger)';
      errorSpan.style.fontSize = '0.9rem';
      mediaContainer.appendChild(errorSpan);
    };
    img.addEventListener('click', () => openFullscreen(file.url, file.mime));
    mediaContainer.appendChild(img);
  } else if (mime.startsWith('video/')) {
    const video = document.createElement('video');
    video.src = file.url;
    video.controls = true;
    video.preload = 'metadata';
    video.style.maxWidth = '100%';
    video.style.maxHeight = '300px';
    video.style.borderRadius = '8px';
    video.onerror = () => {
      video.style.display = 'none';
      const errorSpan = document.createElement('span');
      errorSpan.textContent = '⚠️ Не удалось загрузить видео';
      errorSpan.style.color = 'var(--danger)';
      errorSpan.style.fontSize = '0.9rem';
      mediaContainer.appendChild(errorSpan);
    };
    video.addEventListener('click', () => openFullscreen(file.url, file.mime));
    mediaContainer.appendChild(video);
  }
  container.appendChild(mediaContainer);
}

// Рендеринг двух элементов (1fr 1fr)
function renderTwoItems(container, items) {
  const grid = document.createElement('div');
  grid.style.display = 'grid';
  grid.style.gridTemplateColumns = '1fr 1fr';
  grid.style.gap = '2px';
  grid.style.borderRadius = '8px';
  grid.style.overflow = 'hidden';

  items.forEach(item => {
    const media = createMediaElement(item);
    grid.appendChild(media);
  });

  container.appendChild(grid);
}

// Рендеринг трёх элементов (первый большой, два справа)
function renderThreeItems(container, items) {
  const grid = document.createElement('div');
  grid.style.display = 'grid';
  grid.style.gridTemplateColumns = '2fr 1fr';
  grid.style.gap = '2px';
  grid.style.borderRadius = '8px';
  grid.style.overflow = 'hidden';

  const left = createMediaElement(items[0]);
  grid.appendChild(left);

  const rightColumn = document.createElement('div');
  rightColumn.style.display = 'grid';
  rightColumn.style.gridTemplateRows = '1fr 1fr';
  rightColumn.style.gap = '2px';
  rightColumn.appendChild(createMediaElement(items[1]));
  rightColumn.appendChild(createMediaElement(items[2]));

  grid.appendChild(rightColumn);
  container.appendChild(grid);
}

// Рендеринг четырёх элементов (2x2)
function renderFourItems(container, items) {
  const grid = document.createElement('div');
  grid.style.display = 'grid';
  grid.style.gridTemplateColumns = '1fr 1fr';
  grid.style.gridTemplateRows = '1fr 1fr';
  grid.style.gap = '2px';
  grid.style.borderRadius = '8px';
  grid.style.overflow = 'hidden';

  items.forEach(item => {
    grid.appendChild(createMediaElement(item));
  });

  container.appendChild(grid);
}

// Создание элемента медиа (изображение/видео) с обёрткой для единообразного размера
function createMediaElement(file) {
  const wrapper = document.createElement('div');
  wrapper.style.position = 'relative';
  wrapper.style.width = '100%';
  wrapper.style.paddingTop = `${(1 / (file.aspectRatio || 1)) * 100}%`; // сохраняем пропорции
  wrapper.style.backgroundColor = '#f0f0f0';
  wrapper.style.cursor = 'pointer';

  const media = document.createElement(file.mime?.startsWith('video/') ? 'video' : 'img');
  media.src = file.url;
  if (file.mime?.startsWith('video/')) {
    media.controls = false; // в галерее контролы скрыты, клик открывает fullscreen
  }
  media.style.position = 'absolute';
  media.style.top = '0';
  media.style.left = '0';
  media.style.width = '100%';
  media.style.height = '100%';
  media.style.objectFit = 'cover';
  media.style.borderRadius = '0';

  media.addEventListener('click', (e) => {
    e.stopPropagation();
    openFullscreen(file.url, file.mime);
  });

  wrapper.appendChild(media);
  return wrapper;
}

function renderGridGallery(container, items) {
  const grid = document.createElement('div');
  grid.style.display = 'grid';
  grid.style.gridTemplateColumns = 'repeat(auto-fill, minmax(120px, 1fr))';
  grid.style.gap = '2px';
  grid.style.borderRadius = '8px';
  grid.style.overflow = 'hidden';

  items.forEach(item => {
    const media = createMediaElement(item);
    grid.appendChild(media);
  });

  container.appendChild(grid);
}

// Обновлённая renderGallery
export async function renderGallery(container, files) {
  // Получаем пропорции всех файлов
  const items = await Promise.all(files.map(async (file) => {
    const mime = file.mime || file.type;
    let width, height;
    if (mime.startsWith('image/')) {
      try {
        const dims = await getImageDimensions(file.url);
        width = dims.width;
        height = dims.height;
      } catch {
        width = 1; height = 1;
      }
    } else if (mime.startsWith('video/')) {
      try {
        const dims = await getVideoDimensions(file.url);
        width = dims.width;
        height = dims.height;
      } catch {
        width = 16; height = 9; // fallback 16:9
      }
    } else {
      width = 1; height = 1;
    }
    return { ...file, width, height, aspectRatio: width / height };
  }));

  const galleryDiv = document.createElement('div');
  galleryDiv.className = 'gallery-message';
  galleryDiv.style.borderRadius = '8px';
  galleryDiv.style.overflow = 'hidden';

  const count = items.length;
  if (count === 1) {
    renderSingleMedia(galleryDiv, items[0]);
  } else if (count === 2) {
    renderTwoItems(galleryDiv, items);
  } else if (count === 3) {
    renderThreeItems(galleryDiv, items);
  } else if (count === 4) {
    renderFourItems(galleryDiv, items);
  } else {
    renderGridGallery(galleryDiv, items);
  }

  container.appendChild(galleryDiv);
}

// Пример функции открытия полноэкранной галереи (можно реализовать по необходимости)
function openFullscreenGallery(files) {
  // Здесь можно реализовать модальное окно с просмотром всех файлов
  console.log('Open fullscreen gallery with', files.length, 'files');
}

// Проверка, является ли файл медиа (изображение или видео)
function isMediaFile(file) {
  return file.type.startsWith('image/') || file.type.startsWith('video/');
}

// Загрузка одного файла на сервер, возвращает Promise с fileData
function uploadFile(file) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', API + '/api/upload', true);
    xhr.withCredentials = true;

    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable) {
        // Можно обновлять прогресс, но для групповой загрузки проще отслеживать общий прогресс отдельно
        // Пока не используем
      }
    });

    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const fileData = JSON.parse(xhr.responseText);
          fileData.mime = fileData.type; // добавляем поле mime для единообразия
          resolve(fileData);
        } catch (err) {
          reject(err);
        }
      } else {
        reject(new Error('Upload failed'));
      }
    });

    xhr.addEventListener('error', () => reject(new Error('Network error')));

    const formData = new FormData();
    formData.append('file', file);
    xhr.send(formData);
  });
}

async function sendGallery(files, replyToId) {
  const total = files.length;
  const progressId = `gallery-${Date.now()}-${Math.random()}`;
  let completed = 0;
  const uploadedFiles = [];

  showGalleryProgress(progressId, completed, total);

  for (const file of files) {
    try {
      const fileData = await uploadFile(file);
      uploadedFiles.push(fileData);
      completed++;
      updateGalleryProgress(progressId, completed, total);
    } catch (err) {
      removeGalleryProgress(progressId);
      throw new Error(`Failed to upload ${file.name}: ${err.message}`);
    }
  }

  const galleryMessage = {
    type: 'gallery',
    files: uploadedFiles
  };

  try {
    const msg = await api(`/api/conversations/${state.currentConversationId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ body: JSON.stringify(galleryMessage), replyToId }),
    });
    if (!state.currentConversationIsGroup) msg.read = false;
    appendMessageToChat(msg);
    updateSidebarRow(state.currentConversationId, `📷 Галерея (${total} файлов)`);
  } finally {
    removeGalleryProgress(progressId);
  }
}

function showGalleryProgress(progressId, completed, total) {
  const messagesList = $('messages-list');
  if (!messagesList) return;

  const progressDiv = document.createElement('div');
  progressDiv.id = progressId;
  progressDiv.className = 'message system';
  progressDiv.innerHTML = `
    <div class="file-upload-progress">
      <div class="file-name">📸 Загрузка галереи (${completed}/${total})</div>
      <div class="progress-bar-container">
        <div class="progress-bar" style="width: ${(completed/total)*100}%"></div>
      </div>
    </div>
  `;
  messagesList.appendChild(progressDiv);
  scrollMessagesToBottom();
}

function updateGalleryProgress(progressId, completed, total) {
  const progressDiv = $(progressId);
  if (!progressDiv) return;
  const bar = progressDiv.querySelector('.progress-bar');
  const nameSpan = progressDiv.querySelector('.file-name');
  if (bar) bar.style.width = `${(completed/total)*100}%`;
  if (nameSpan) nameSpan.textContent = `📸 Загрузка галереи (${completed}/${total})`;
}

function removeGalleryProgress(progressId) {
  const progressDiv = $(progressId);
  if (progressDiv) progressDiv.remove();
}

export function openFullscreen(url, mimeType) {
  const existingModal = document.querySelector('.file-fullscreen-modal');
  if (existingModal) {
    document.body.removeChild(existingModal);
  }
  
  const modal = document.createElement('div');
  modal.className = 'file-fullscreen-modal';
  modal.style.position = 'fixed';
  modal.style.inset = '0';
  modal.style.background = 'rgba(0, 0, 0, 0.95)';
  modal.style.display = 'flex';
  modal.style.alignItems = 'center';
  modal.style.justifyContent = 'center';
  modal.style.zIndex = '2000';
  modal.style.padding = '2rem';
  
  const content = document.createElement('div');
  content.style.position = 'relative';
  content.style.maxWidth = '90vw';
  content.style.maxHeight = '90vh';
  
  const closeBtn = document.createElement('button');
  closeBtn.style.position = 'absolute';
  closeBtn.style.top = '-40px';
  closeBtn.style.right = '0';
  closeBtn.style.background = 'none';
  closeBtn.style.border = 'none';
  closeBtn.style.color = 'white';
  closeBtn.style.fontSize = '2rem';
  closeBtn.style.cursor = 'pointer';
  closeBtn.style.padding = '8px';
  closeBtn.innerHTML = '✕';
  
  const escHandler = (e) => {
    if (e.key === 'Escape') {
      document.body.removeChild(modal);
      document.removeEventListener('keydown', escHandler);
    }
  };
  
  closeBtn.onclick = () => {
    document.body.removeChild(modal);
    document.removeEventListener('keydown', escHandler);
  };
  
  content.appendChild(closeBtn);
  
  if (mimeType.startsWith('image/')) {
    const img = document.createElement('img');
    img.src = url;
    img.style.maxWidth = '100%';
    img.style.maxHeight = '90vh';
    img.style.objectFit = 'contain';
    img.style.borderRadius = '8px';
    content.appendChild(img);
  } else if (mimeType.startsWith('video/')) {
    const video = document.createElement('video');
    video.src = url;
    video.controls = true;
    video.autoplay = true;
    video.style.maxWidth = '100%';
    video.style.maxHeight = '90vh';
    content.appendChild(video);
  }
  
  modal.appendChild(content);
  
  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      document.body.removeChild(modal);
      document.removeEventListener('keydown', escHandler);
    }
  });
  
  document.addEventListener('keydown', escHandler);
  document.body.appendChild(modal);
}


