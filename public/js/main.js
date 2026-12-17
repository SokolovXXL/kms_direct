// ==========================================
// Application Entry Point: Auth, Screen Routing & Initialization
// ==========================================

import { state, $, show, hide, isMobile, replyCancel } from './state.js';
import {
  api,
  startNotificationStream,
  stopNotificationStream,
  subscribeUserToPush,
} from './api.js';
import { unlockAudio, showToast } from './utils.js';
import {
  adjustChatMessagesPadding,
  updateChatMessagesPaddingBottom,
  createScrollDownButton,
  setupScrollListener,
  initContextMenu,
  clearReplyTo,
  renderFilePreviews,
  updateSendFormPosition,
  setReplyTo,
  showContextMenuAt,
} from './ui/chat.js';
import {
  showSidebar,
  showChat,
  loadConversationList,
  restoreLastConversation,
  loadNotificationCount,
} from './ui/sidebar.js';
import { checkAndAddFriendFromUrl, processInviteJoin, addFriendByCode } from './ui/modals.js';
import { initSignalingChannel, endCall } from './ui/calls.js';

export function showAuthError(msg) {
  const el = $('auth-error');
  if (el) el.textContent = msg || '';
}

// API функция с автоматической отправкой cookies

export async function tryAutoLogin() {

  try {
    const me = await api('/api/me');
    state.currentUser = me;
    localStorage.setItem('user', JSON.stringify(me));
    // Проверяем, есть ли ожидающий код друга
    const pendingCode = localStorage.getItem('pendingFriendCode');
    if (pendingCode) {
      localStorage.removeItem('pendingFriendCode');
      await addFriendByCode(pendingCode);
    }
  } catch (err) {
    state.currentUser = null;
    localStorage.removeItem('user');
  }
  renderScreen();
  await processInviteJoin();
}

export function renderScreen() {
  console.log('renderScreen called', { currentUser: state.currentUser });
  if ('serviceWorker' in navigator && 'PushManager' in window) {
    navigator.serviceWorker.register('/sw.js')
      .then(registration => {
        console.log('Service Worker registered');
        return Notification.requestPermission();
      })
      .then(permission => {
        if (permission === 'granted') {
          subscribeUserToPush();
        }
      })
      .catch(err => console.error('Service Worker error:', err));
  }

  if (state.currentUser) {
    hide($('auth-screen'));
    show($('main-screen'));
    
    const headerUsername = $('header-username');
    if (headerUsername) headerUsername.textContent = state.currentUser.display_name || state.currentUser.username;
    
    if (!state.currentUser.friend_code) fetchMe();
    
    startNotificationStream();
    loadConversationList();
    loadNotificationCount();
    
    initSignalingChannel();
    
    if (isMobile()) {
      showSidebar();
    }
  } else {
    show($('auth-screen'));
    hide($('main-screen'));
    stopNotificationStream();
    localStorage.removeItem('lastConversationId');
  }
}


export async function fetchMe() {
  try {
    const me = await api('/api/me');
    if (state.currentUser) {
      state.currentUser.friend_code = me.friend_code;
      state.currentUser.display_name = me.display_name;
      localStorage.setItem('user', JSON.stringify(state.currentUser));
    }
  } catch (_) {}
}

// ---- Auth ----
const loginForm = $('login-form');
if (loginForm) {
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAuthError('');
    
    try {
      const data = await api('/api/login', {
        method: 'POST',
        body: JSON.stringify({
          username: $('login-username').value.trim(),
          password: $('login-password').value,
        }),
      });
      
      state.currentUser = data.user;
      localStorage.setItem('user', JSON.stringify(state.currentUser));
      $('login-password').value = '';
      
      // ✅ Добавляем друга только после успешного входа
      const pendingCode = localStorage.getItem('pendingFriendCode');
      if (pendingCode) {
        localStorage.removeItem('pendingFriendCode');
        await addFriendByCode(pendingCode);
      }
      
      renderScreen();
    } catch (err) {
      showAuthError(err.message);
    }
  });
}

const registerForm = $('register-form');
if (registerForm) {
  registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAuthError('');
    
    try {
      const data = await api('/api/register', {
        method: 'POST',
        body: JSON.stringify({
          username: $('register-username').value.trim(),
          password: $('register-password').value,
        }),
      });
      
      state.currentUser = data.user;
      localStorage.setItem('user', JSON.stringify(state.currentUser));
      $('register-password').value = '';
      
      // ✅ Добавляем друга только после успешной регистрации
      const pendingCode = localStorage.getItem('pendingFriendCode');
      if (pendingCode) {
        localStorage.removeItem('pendingFriendCode');
        await addFriendByCode(pendingCode);
      }
      
      renderScreen();
    } catch (err) {
      showAuthError(err.message);
    }
  });
}

const logoutBtn = $('btn-logout');
if (logoutBtn) {
  logoutBtn.addEventListener('click', async () => {
    if (state.callActive) await endCall();
    if (state.signalingChannel) {
      state.signalingChannel.close();
      state.signalingChannel = null;
    }
    
    try {
      await api('/api/logout', { method: 'POST' });
    } catch (_) {}
    
    state.currentUser = null;
    localStorage.removeItem('user');
    localStorage.removeItem('lastConversationId');
    state.currentConversationId = null;
    renderScreen();
  });
}


// ---- Window resize handling ----
window.addEventListener('resize', () => {
  const layout = document.querySelector('.layout');
  if (!layout) return;
  
  if (!isMobile()) {
    layout.classList.remove('chat-open');
  } else {
    if (!state.currentConversationId) {
      showSidebar();
    } else {
      showChat();
    }
  }
  adjustChatMessagesPadding();
  updateChatMessagesPaddingBottom();
});

// ---- Initialization ----
document.addEventListener('DOMContentLoaded', () => {
  console.log('DOM loaded, initializing app');
  adjustChatMessagesPadding();
  state.filePreviewList = document.getElementById('file-preview-list');
  state.fileTypeMenu = document.getElementById('file-type-menu');
  
  state.scrollDownBtn = createScrollDownButton();
  setupScrollListener();
  
  const header = $('chat-header');
  if (header && isMobile() && !$('mobile-back-btn')) {
    const btn = document.createElement('button');
    btn.innerHTML = '←';
    btn.id = 'mobile-back-btn';
    btn.setAttribute('aria-label', 'Back');
    
    btn.style.fontSize = '26px';
    btn.style.marginRight = '12px';
    btn.style.cursor = 'pointer';
    btn.style.background = 'none';
    btn.style.border = 'none';
    btn.style.color = 'var(--text)';
    btn.style.zIndex = '999';
    btn.style.padding = '0 5px';
    btn.style.minWidth = '44px';
    btn.style.minHeight = '44px';
    
    btn.onclick = () => {
      showSidebar();
    };
    
    header.insertBefore(btn, header.firstChild);
  }
  initContextMenu();
  // Привязка обработчиков к сообщениям
  const messagesList = document.getElementById('messages-list');
  // Добавляем обработчик для кнопки отмены ответа
  if (replyCancel) {
    replyCancel.addEventListener('click', clearReplyTo);
  }
  if (messagesList) {
    // Двойной клик
    messagesList.addEventListener('dblclick', (e) => {
      const message = e.target.closest('.message');
      if (!message) return;
      const interactive = e.target.closest('button, a, .audio-play-btn, .audio-download-btn, .delete-message-btn, input, label, video, audio');
      if (interactive) return;
      setReplyTo(message);
      e.preventDefault();
    });

    // Правый клик (контекстное меню)
    messagesList.addEventListener('contextmenu', (e) => {
      const message = e.target.closest('.message');
      if (!message) return;
      const interactive = e.target.closest('button, a, .audio-play-btn, .audio-download-btn, .delete-message-btn, input, label, video, audio');
      if (interactive) return;
      showContextMenuAt(message, e.clientX, e.clientY);
      e.preventDefault();
      e.stopPropagation();
    });

    // Свайпы для мобильных (ответ влево, назад вправо)
    let touchStartX = 0, touchStartY = 0;
    let isVerticalSwipe = false;

    messagesList.addEventListener('touchstart', (e) => {
      const touch = e.touches[0];
      touchStartX = touch.clientX;
      touchStartY = touch.clientY;
      isVerticalSwipe = false;
    });

    messagesList.addEventListener('touchmove', (e) => {
      if (!touchStartX) return;
      const touch = e.touches[0];
      const dx = touch.clientX - touchStartX;
      const dy = touch.clientY - touchStartY;
      
      // Если вертикальное движение превысило 20px, считаем жест вертикальным скроллом
      if (Math.abs(dy) > 20 && !isVerticalSwipe) {
        isVerticalSwipe = true;
      }
      
      // Если это вертикальный скролл – не обрабатываем горизонтальные команды
      if (isVerticalSwipe) return;
      
      // Горизонтальный жест: только если смещение по X больше Y и превышает порог
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
        if (dx < 0) { // Свайп влево → ответить на сообщение
          const message = e.target.closest('.message');
          if (message) {
            setReplyTo(message);
            e.preventDefault();
            touchStartX = 0; // сброс, чтобы не обрабатывать повторно
          }
        } else if (dx > 0) { // Свайп вправо → вернуться к списку чатов
          e.preventDefault();
          touchStartX = 0;
          if (isMobile()) {
            showSidebar();
          }
        }
      }
    });

    messagesList.addEventListener('touchend', () => {
      touchStartX = 0;
      isVerticalSwipe = false;
    });
  }
  renderFilePreviews();
  tryAutoLogin();
  updateChatMessagesPaddingBottom();
  updateChatMessagesPaddingBottom();
  checkAndAddFriendFromUrl();
});
// Auth tabs switching
const tabs = document.querySelectorAll('.auth-tab');
const authError = document.getElementById('auth-error');

if (tabs.length) {
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      tabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');

      if (target === 'login') {
        loginForm.classList.add('active');
        registerForm.classList.remove('active');
      } else {
        registerForm.classList.add('active');
        loginForm.classList.remove('active');
      }

      // Clear error when switching
      if (authError) authError.textContent = '';
    });
  });
}
