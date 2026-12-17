// ==========================================
// Modals: Friends, Profile, Password, Delete Account, Groups & Channels
// ==========================================

import { state, $, show, hide, isMobile } from '../state.js';
import { api, stopNotificationStream } from '../api.js';
import { escapeHtml, copyToClipboard, showToast } from '../utils.js';
import { loadConversationList, selectConversation, showChat, showSidebar } from './sidebar.js';
import { adjustChatMessagesPadding } from './chat.js';
import { endCall } from './calls.js';
import { renderScreen } from '../main.js';

// ---- Friends modal ----

// Добавление друга по ссылке
export async function addFriendByCode(code) {
  if (!code) return false;
  try {
    const result = await api('/api/friends', {
      method: 'POST',
      body: JSON.stringify({ friendCode: code })
    });
    // После добавления друга создаём личный чат
    if (result && result.id) {
      const dmData = await api('/api/dms', {
        method: 'POST',
        body: JSON.stringify({ otherUserId: result.id })
      });
      showToast(`Пользователь ${result.username} добавлен в друзья!`, 'success');
      if (dmData && dmData.conversationId) {
        await selectConversation(dmData.conversationId);
        if (isMobile()) showChat();
      }
      return true;
    }
  } catch (err) {
    console.error('Add friend by code error:', err);
    if (err.message.includes('already')) {
      showToast('Этот пользователь уже у вас в друзьях', 'info');
    } else {
      showToast('Не удалось добавить друга по ссылке: ' + err.message, 'error');
    }
    return false;
  }
  return false;
}

// Обработка параметра code в URL
export function checkAndAddFriendFromUrl() {
  const urlParams = new URLSearchParams(window.location.search);
  const code = urlParams.get('code');
  if (!code) return;

  // Убираем параметр из URL, чтобы при обновлении страницы не добавлять повторно
  const newUrl = window.location.origin + window.location.pathname;
  window.history.replaceState({}, document.title, newUrl);

  if (state.currentUser) {
    // Пользователь уже авторизован – сразу добавляем
    addFriendByCode(code);
  } else {
    // Сохраняем код в localStorage для добавления после входа
    localStorage.setItem('pendingFriendCode', code);
  }
}



const btnShareLink = document.getElementById('btn-share-link');
if (btnShareLink) {
  btnShareLink.addEventListener('click', () => {
    const friendCode = state.currentUser?.friend_code;
    if (!friendCode) return;
    const shareUrl = `${window.location.origin}/?code=${friendCode}`;
    if (navigator.share) {
      navigator.share({
        title: 'Приглашение в друзья',
        text: 'Присоединяйся ко мне в мессенджере!',
        url: shareUrl
      }).catch(() => {
        copyToClipboard(shareUrl);
        showToast('Ссылка скопирована в буфер обмена', 'info');
      });
    } else {
      copyToClipboard(shareUrl);
      showToast('Ссылка скопирована в буфер обмена', 'info');
    }
  });
}


const btnFriends = $('btn-friends');
if (btnFriends) {
  btnFriends.addEventListener('click', async () => {
    show($('modal-friends'));
    
    const friendsError = $('friends-error');
    const myFriendCode = $('my-friend-code');
    const friendCodeInput = $('friend-code-input');
    const friendsList = $('friends-list');
    
    if (friendsError) friendsError.textContent = '';
    if (myFriendCode) myFriendCode.textContent = state.currentUser?.friend_code || '…';
    if (friendCodeInput) friendCodeInput.value = '';
    if (!friendsList) return;
    
    friendsList.innerHTML = '';
    
    try {
      const friends = await api('/api/friends');
      
      for (const u of friends) {
        const li = document.createElement('li');
        li.textContent = u.name || u.username;
        friendsList.appendChild(li);
      }
      
      if (friends.length === 0) {
        const li = document.createElement('li');
        li.textContent = 'Пока нет друзей. Поделитесь своим кодом или добавьте чужой.';
        li.style.color = 'var(--text-muted)';
        li.style.fontStyle = 'italic';
        friendsList.appendChild(li);
      }
    } catch (_) {
      const li = document.createElement('li');
      li.textContent = 'Could not load friends';
      li.style.color = 'var(--text-muted)';
      li.style.fontStyle = 'italic';
      friendsList.appendChild(li);
    }
  });
}

const btnCopyCode = $('btn-copy-code');
if (btnCopyCode) {
  btnCopyCode.addEventListener('click', () => {
    const code = state.currentUser?.friend_code;
    if (code && navigator.clipboard) {
      navigator.clipboard.writeText(code);
      showToast('Скопировано', 'info');
    }
  });
}

const btnAddFriend = $('btn-add-friend');
if (btnAddFriend) {
  btnAddFriend.addEventListener('click', async () => {
    const codeInput = $('friend-code-input');
    const errEl = $('friends-error');
    if (!errEl || !codeInput) return;

    errEl.textContent = '';
    const code = codeInput.value.trim();

    // 1. Валидация
    if (!code) {
      errEl.textContent = 'Введите код друга';
      return;
    }

    // 2. Блокируем кнопку на время запроса (чтобы не спамить)
    const originalText = btnAddFriend.textContent;
    btnAddFriend.disabled = true;
    btnAddFriend.textContent = 'Добавить';

    try {
      // 3. Запрос на добавление друга
      const addedFriend = await api('/api/friends', {
        method: 'POST',
        body: JSON.stringify({ friendCode: code })
      });

      // 4. Убедимся, что сервер вернул объект с id друга
      if (!addedFriend || !addedFriend.id) {
        throw new Error('Сервер не вернул данные о друге');
      }

      // 5. Создаём личный чат (если ещё не существует)
      const dmData = await api('/api/dms', {
        method: 'POST',
        body: JSON.stringify({ otherUserId: addedFriend.id })
      });

      if (!dmData || !dmData.conversationId) {
        throw new Error('Не удалось создать чат');
      }

      // 6. Успех – очищаем поле, обновляем список, переходим в чат
      codeInput.value = '';
      errEl.textContent = '';
      await loadConversationList();
      selectConversation(dmData.conversationId);
      if (isMobile()) setTimeout(() => showChat(), 10);
      showToast('Друг добавлен, чат создан', 'success');

      // 7. Обновляем список друзей в модалке (если она открыта)
      try {
        const friends = await api('/api/friends');
        const ul = $('friends-list');
        if (ul) {
          ul.innerHTML = '';
          for (const u of friends) {
            const li = document.createElement('li');
            li.textContent = u.username;
            ul.appendChild(li);
          }
        }
      } catch (e) { /* не критично */ }

    } catch (err) {
      // 8. Показываем понятную ошибку
      console.error('Add friend error:', err);
      errEl.textContent = err.message || 'Не удалось добавить друга. Проверьте код и повторите.';
    } finally {
      btnAddFriend.disabled = false;
      btnAddFriend.textContent = originalText;
    }
  });
}


const modalFriends = $('modal-friends');
if (modalFriends) {
  modalFriends.addEventListener('click', (e) => {
    if (e.target.id === 'modal-friends') hide($('modal-friends'));
  });
}

// ---- Delete account ----
const btnDeleteAccount = $('btn-delete-account');
if (btnDeleteAccount) {
  btnDeleteAccount.addEventListener('click', () => {
    hide($('modal-profile'));
    show($('modal-delete-confirm'));
    const deletePassword = $('delete-password');
    const deleteError = $('delete-error');
    if (deletePassword) deletePassword.value = '';
    if (deleteError) deleteError.textContent = '';
  });
}

const modalDeleteConfirm = $('modal-delete-confirm');
if (modalDeleteConfirm) {
  modalDeleteConfirm.addEventListener('click', (e) => {
    if (e.target.id === 'modal-delete-confirm') hide($('modal-delete-confirm'));
  });
}

const btnConfirmDelete = $('btn-confirm-delete');
if (btnConfirmDelete) {
  btnConfirmDelete.addEventListener('click', async () => {
    const password = $('delete-password')?.value;
    const errEl = $('delete-error');
    if (!errEl) return;
    
    errEl.textContent = '';
    
    if (!password) {
      errEl.textContent = 'Введите ваш пароль';
      return;
    }
    
    // Завершаем активный звонок и закрываем сигнальный канал перед удалением
    if (state.callActive) await endCall();
    if (state.signalingChannel) {
      state.signalingChannel.close();
      state.signalingChannel = null;
    }
    
    try {
      await api('/api/account', {
        method: 'DELETE',
        body: JSON.stringify({ password }),
      });
      
      hide($('modal-delete-confirm'));
      
      state.currentUser = null;
      localStorage.removeItem('user');
      state.currentConversationId = null;
      renderScreen();
    } catch (err) {
      errEl.textContent = err.message || 'Failed';
    }
  });
}

// ---- Profile menu ----
const btnMenu = $('btn-menu');
const modalProfile = $('modal-profile');
const btnSaveDisplayName = $('btn-save-display-name');
const profileDisplayNameInput = $('profile-display-name');
const profileError = $('profile-error');

// Новая модалка смены пароля
const modalChangePassword = document.getElementById('modal-change-password');
const btnChangePassword = document.getElementById('btn-change-password');
const btnConfirmChangePassword = document.getElementById('btn-confirm-change-password');

// Открытие модалки смены пароля
if (btnChangePassword) {
  btnChangePassword.addEventListener('click', () => {
    // Очищаем поля и ошибки перед показом
    document.getElementById('change-old-password').value = '';
    document.getElementById('change-new-password').value = '';
    document.getElementById('change-confirm-password').value = '';
    document.getElementById('change-password-error').textContent = '';
    // Закрываем модалку профиля, чтобы не было наложения
    hide(modalProfile);
    show(modalChangePassword);
  });
}

// Подтверждение смены пароля
if (btnConfirmChangePassword) {
  btnConfirmChangePassword.addEventListener('click', async () => {
    const oldPassword = document.getElementById('change-old-password').value.trim();
    const newPassword = document.getElementById('change-new-password').value.trim();
    const confirmPassword = document.getElementById('change-confirm-password').value.trim();
    const errorEl = document.getElementById('change-password-error');
    errorEl.textContent = '';

    if (!oldPassword || !newPassword || !confirmPassword) {
      errorEl.textContent = 'Все поля обязательны для заполнения';
      return;
    }
    if (newPassword.length < 6) {
      errorEl.textContent = 'Новый пароль должен содержать минимум 6 символов';
      return;
    }
    if (newPassword !== confirmPassword) {
      errorEl.textContent = 'Пароли не совпадают';
      return;
    }

    try {
      await api('/api/change-password', {
        method: 'POST',
        body: JSON.stringify({ oldPassword, newPassword })
      });

      showToast('Пароль успешно изменён. Пожалуйста, войдите снова.', 'success');

      if (state.callActive) await endCall();
      if (state.signalingChannel) {
        state.signalingChannel.close();
        state.signalingChannel = null;
      }

      await api('/api/logout', { method: 'POST' });

      state.currentUser = null;
      localStorage.removeItem('user');
      localStorage.removeItem('lastConversationId');
      state.currentConversationId = null;
      renderScreen();

      hide(modalChangePassword);
      hide(modalProfile);
    } catch (err) {
      errorEl.textContent = err.message || 'Ошибка при смене пароля';
    }
  });
}

// Закрытие модалки смены пароля по клику на фон
if (modalChangePassword) {
  modalChangePassword.addEventListener('click', (e) => {
    if (e.target.id === 'modal-change-password') hide(modalChangePassword);
  });
}

// Остальной код (меню, сохранение отображаемого имени, удаление аккаунта и т.д.) остаётся без изменений

if (btnMenu) {
  btnMenu.addEventListener('click', () => {
    if (modalProfile && state.currentUser) {
      profileDisplayNameInput.value = state.currentUser.display_name || state.currentUser.username;
      profileError.textContent = '';
      show(modalProfile);
    }
  });
}

if (modalProfile) {
  modalProfile.addEventListener('click', (e) => {
    if (e.target.id === 'modal-profile') hide(modalProfile);
  });
}

if (btnSaveDisplayName) {
  btnSaveDisplayName.addEventListener('click', async () => {
    const newName = profileDisplayNameInput.value.trim();
    if (!newName) {
      profileError.textContent = 'Имя не может быть пустым';
      return;
    }
    if (newName.length < 2) {
      profileError.textContent = 'Имя должно содержать минимум 2 символа';
      return;
    }
    try {
      const result = await api('/api/display-name', {
        method: 'POST',
        body: JSON.stringify({ displayName: newName })
      });
      state.currentUser.display_name = result.displayName;
      localStorage.setItem('user', JSON.stringify(state.currentUser));
      const headerUsername = $('header-username');
      if (headerUsername) headerUsername.textContent = state.currentUser.display_name || state.currentUser.username;
      hide(modalProfile);
      loadConversationList();
    } catch (err) {
      profileError.textContent = err.message;
    }
  });
}

export async function processInviteJoin() {
  const urlParams = new URLSearchParams(window.location.search);
  const token = urlParams.get('join');
  if (token) {
    // Убираем параметр из URL, чтобы не повторять
    const newUrl = window.location.origin + window.location.pathname;
    window.history.replaceState({}, document.title, newUrl);

    if (!state.currentUser) {
      localStorage.setItem('pendingInviteToken', token);
      return;
    }

    try {
      const result = await api('/api/join', { method: 'POST', body: JSON.stringify({ token }) });
      showToast('Вы присоединились к беседе!', 'success');
      await loadConversationList();
      selectConversation(result.conversationId);
      if (isMobile()) showChat();
    } catch (err) {
      showToast(err.message, 'error');
    }
    return;
  }

  // Если токена в URL нет, но есть сохранённый в localStorage
  const pendingToken = localStorage.getItem('pendingInviteToken');
  if (pendingToken && state.currentUser) {
    localStorage.removeItem('pendingInviteToken');
    try {
      const result = await api('/api/join', { method: 'POST', body: JSON.stringify({ token: pendingToken }) });
      showToast('Вы присоединились к беседе!', 'success');
      await loadConversationList();
      selectConversation(result.conversationId);
      if (isMobile()) showChat();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }
}


// ---- GROUPS ----
const btnGroups = $('btn-groups');
const btnCreateGroupBtn = $('btn-create-group-btn');
const modalGroupInfo = $('modal-group-info');
const modalAddMember = $('modal-add-member');

export async function loadGroupsList() {
  const list = $('groups-list');
  if (!list) return;
  
  list.innerHTML = '<li style="color:var(--text-muted);">Loading...</li>';
  
  try {
    const conversations = await api('/api/conversations');
    const groups = conversations.filter(c => c.isGroup);
    
    list.innerHTML = '';
    
    if (groups.length === 0) {
      list.innerHTML = '<li style="color:var(--text-muted);">No groups yet. Create one!</li>';
      return;
    }
    
    groups.forEach(group => {
      const li = document.createElement('li');
      li.style.display = 'flex';
      li.style.justifyContent = 'space-between';
      li.style.alignItems = 'center';
      li.style.padding = '0.5rem 1rem';
      
      const nameSpan = document.createElement('span');
      nameSpan.textContent = group.title || 'Unnamed Group';
      
      const viewBtn = document.createElement('button');
      viewBtn.textContent = 'View';
      viewBtn.style.padding = '0.25rem 0.5rem';
      viewBtn.addEventListener('click', () => {
        hide($('modal-groups-list'));
        selectConversation(group.id);
        showGroupInfoButton(group.id, group.title);
        if (isMobile()) showChat();
      });
      
      li.appendChild(nameSpan);
      li.appendChild(viewBtn);
      list.appendChild(li);
    });
  } catch (err) {
    list.innerHTML = '<li style="color:var(--danger);">Не удалось загрузить группы</li>';
  }
}

if (btnGroups) {
  btnGroups.addEventListener('click', async () => {
    show($('modal-groups-list'));
    await loadGroupsList();
  });
}

if (btnCreateGroupBtn) {
  btnCreateGroupBtn.addEventListener('click', async () => {
    show(modalCreateGroup);
    await loadFriendsForGroup();
  });
}

// Также в обработчике клика по модалке (если есть)
const modalCreateGroup = $('modal-create-group');
if (modalCreateGroup) {
  modalCreateGroup.addEventListener('click', (e) => {
    if (e.target.id === 'modal-create-group') {
      hide(modalCreateGroup);
      state.creatingChannel = false;
      document.querySelector('#modal-create-group h2').textContent = 'Create group';
      $('btn-create-group').textContent = 'Create group';
    }
  });
}

if (modalCreateGroup) {
  modalCreateGroup.addEventListener('click', (e) => {
    if (e.target.id === 'modal-create-group') hide(modalCreateGroup);
  });
}

const modalGroupsList = $('modal-groups-list');
if (modalGroupsList) {
  modalGroupsList.addEventListener('click', (e) => {
    if (e.target.id === 'modal-groups-list') hide(modalGroupsList);
  });
}

export async function loadFriendsForGroup() {
  const list = $('group-friends-list');
  if (!list) return;
  
  list.innerHTML = '';
  $('group-error').textContent = '';
  $('group-title').value = '';
  
  try {
    const friends = await api('/api/friends');
    
    if (friends.length === 0) {
      list.innerHTML = '<li style="color:var(--text-muted); padding:1rem;">Сначала добавьте друзей</li>';
      return;
    }
    
    friends.forEach(friend => {
      const li = document.createElement('li');
      li.style.display = 'flex';
      li.style.alignItems = 'center';
      li.style.padding = '0.5rem 1rem';
      
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = friend.id;
      checkbox.id = `friend-${friend.id}`;
      checkbox.style.marginRight = '0.75rem';
      checkbox.style.width = '18px';
      checkbox.style.height = '18px';
      
      const label = document.createElement('label');
      label.htmlFor = `friend-${friend.id}`;
      label.textContent = friend.name || friend.username;
      label.style.flex = '1';
      label.style.cursor = 'pointer';
      
      li.appendChild(checkbox);
      li.appendChild(label);
      list.appendChild(li);
    });
  } catch (err) {
    list.innerHTML = '<li style="color:var(--danger);">Не удалось загрузить друзей</li>';
  }
}

const btnCreateGroup = $('btn-create-group');
if (btnCreateGroup) {
  btnCreateGroup.addEventListener('click', async () => {
    const title = $('group-title').value.trim();
    const checkboxes = document.querySelectorAll('#group-friends-list input[type="checkbox"]:checked');
    const userIds = Array.from(checkboxes).map(cb => parseInt(cb.value, 10));
    const errorEl = $('group-error');
    
    if (!title) {
      errorEl.textContent = 'Название группы обязательно';
      return;
    }
    if (userIds.length === 0) {
      errorEl.textContent = 'Выберите хотя бы одного друга';
      return;
    }
    
    try {
      let data;
      if (state.creatingChannel) {
        data = await api('/api/channels', {
          method: 'POST',
          body: JSON.stringify({ title, userIds })
        });
      } else {
        data = await api('/api/groups', {
          method: 'POST',
          body: JSON.stringify({ title, userIds })
        });
      }
      
      hide($('modal-create-group'));
      // Сбрасываем флаг и восстанавливаем заголовки
      state.creatingChannel = false;
      document.querySelector('#modal-create-group h2').textContent = 'Create group';
      $('btn-create-group').textContent = 'Create group';
      
      await loadConversationList();
      selectConversation(data.conversationId);
      
      // Для канала не показываем кнопку информации (можно убрать), для группы показываем
      if (!state.creatingChannel) { // но creatingChannel уже false, нужно по data понять, канал ли это
        // Пока сервер не возвращает isChannel, можно ориентироваться на флаг, но флаг сброшен.
        // Лучше добавить в ответ сервера поле isChannel. Но для простоты пока сделаем так:
        if (data.conversationId) {
          // Перезагрузим диалоги и попробуем найти
          setTimeout(() => {
            const conv = state.conversationListCache.find(c => c.id === data.conversationId);
            if (conv && !conv.isChannel) {
              showGroupInfoButton(data.conversationId, title);
            } else {
              hideGroupInfoButton();
            }
          }, 500);
        }
      }
      
      if (isMobile()) showChat();
    } catch (err) {
      errorEl.textContent = err.message;
    }
  });
}

const btnCreateChannel = $('btn-create-channel');
if (btnCreateChannel) {
  btnCreateChannel.addEventListener('click', async () => {
    // Используем ту же модалку, что и для группы
    show($('modal-create-group'));
    // Меняем заголовок
    document.querySelector('#modal-create-group h2').textContent = 'Create channel';
    // Меняем текст кнопки создания
    const createBtn = $('btn-create-group');
    createBtn.textContent = 'Create channel';
    // Устанавливаем флаг
    state.creatingChannel = true;
    // Загружаем список друзей
    await loadFriendsForGroup(); // эта функция уже существует
  });
}

export function showInviteModal(link) {
  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.innerHTML = `
    <div class="modal-content">
      <h2>Пригласительная ссылка</h2>
      <p>Поделитесь этой ссылкой – любой авторизованный пользователь сможет присоединиться.</p>
      <input type="text" id="invite-link-input" value="${escapeHtml(link)}" readonly style="width:100%; margin-bottom:1rem;">
      <div class="modal-actions">
        <button class="btn-primary" id="copy-invite-link">Копировать</button>
        <button class="btn-close-modal">Закрыть</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  modal.classList.remove('hidden');

  modal.querySelector('#copy-invite-link').addEventListener('click', () => {
    const input = modal.querySelector('#invite-link-input');
    input.select();
    document.execCommand('copy');
    showToast('Ссылка скопирована', 'info');
  });
  modal.querySelector('.btn-close-modal').addEventListener('click', () => {
    modal.remove();
  });
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.remove();
  });
}

export async function showGroupInfo(groupId, groupTitle) {
  const modal = $('modal-group-info');
  const titleEl = $('group-info-title');
  const listEl = $('group-members-list');
  if (!modal || !titleEl || !listEl) return;
  
  titleEl.textContent = groupTitle || 'Group';
  listEl.innerHTML = '<li style="color:var(--text-muted);">Loading...</li>';
  show(modal);
  
  try {
    const group = await api(`/api/groups/${groupId}`);
    const isChannel = group.isChannel || false;
    
    const currentMember = group.participants.find(p => p.id === state.currentUser.id);
    const isOwner = currentMember?.role === 'owner';
    const isAdmin = currentMember?.role === 'admin' || isOwner;
    
    listEl.innerHTML = '';
    
    group.participants.forEach(member => {
      const li = document.createElement('li');
      li.style.display = 'flex';
      li.style.alignItems = 'center';
      li.style.justifyContent = 'flex-start';
      li.style.padding = '0.5rem 0';
      li.style.gap = '1rem';
      
      const leftDiv = document.createElement('div');
      leftDiv.style.display = 'flex';
      leftDiv.style.alignItems = 'center';
      leftDiv.style.gap = '0.5rem';
      
      const nameSpan = document.createElement('span');
      nameSpan.textContent = (member.name || member.username) + (member.id === state.currentUser.id ? ' (you)' : '');
      leftDiv.appendChild(nameSpan);

      // Иконки ролей
      if (member.role === 'owner') {
        const ownerImg = document.createElement('img');
        ownerImg.src = '/images/owner.png';
        ownerImg.alt = 'Owner';
        ownerImg.style.width = '20px';
        ownerImg.style.height = '20px';
        leftDiv.appendChild(ownerImg);
      } else if (member.role === 'admin') {
        const adminImg = document.createElement('img');
        adminImg.src = '/images/admin.png';
        adminImg.alt = 'Admin';
        adminImg.style.width = '20px';
        adminImg.style.height = '20px';
        leftDiv.appendChild(adminImg);
      }
      
      if (member.muted_until && new Date(member.muted_until) > new Date()) {
        const mutedImg = document.createElement('img');
        mutedImg.src = '/images/mute.png';
        mutedImg.alt = 'Muted';
        mutedImg.style.width = '18px';
        mutedImg.style.height = '18px';
        mutedImg.title = `Muted until ${new Date(member.muted_until).toLocaleString()}`;
        leftDiv.appendChild(mutedImg);
      }
      
      li.appendChild(leftDiv);
      
      // Правая часть — кнопки действий (только для других участников)
      if (member.id !== state.currentUser.id) {
        const actionsDiv = document.createElement('div');
        actionsDiv.style.display = 'flex';
        actionsDiv.style.gap = '0.5rem';
        actionsDiv.style.flexWrap = 'nowrap';
        
        // Если это канал и текущий пользователь не админ — не показываем кнопки
        if (isChannel && !isAdmin) {
          // ничего
        } else {
          // Существующие кнопки (promote, demote, mute, kick)
          if (isOwner && member.role === 'member') {
            const promoteBtn = document.createElement('button');
            promoteBtn.textContent = '⭐';
            promoteBtn.title = 'Сделать админом';
            promoteBtn.className = 'admin-action-btn';
            promoteBtn.addEventListener('click', async (e) => {
              e.stopPropagation();
              try {
                await api(`/api/groups/${groupId}/promote`, {
                  method: 'POST',
                  body: JSON.stringify({ userId: member.id })
                });
                showGroupInfo(groupId, groupTitle);
              } catch (err) {
                alert(err.message);
              }
            });
            actionsDiv.appendChild(promoteBtn);
          }
          
          if (isOwner && member.role === 'admin') {
            const demoteBtn = document.createElement('button');
            demoteBtn.textContent = '⬇️';
            demoteBtn.title = 'Снять админа';
            demoteBtn.className = 'admin-action-btn';
            demoteBtn.addEventListener('click', async (e) => {
              e.stopPropagation();
              try {
                await api(`/api/groups/${groupId}/demote`, {
                  method: 'POST',
                  body: JSON.stringify({ userId: member.id })
                });
                showGroupInfo(groupId, groupTitle);
              } catch (err) {
                alert(err.message);
              }
            });
            actionsDiv.appendChild(demoteBtn);
          }
          
          if ((isOwner || isAdmin) && (member.role !== 'owner' || isOwner)) {
            const isMuted = member.muted_until && new Date(member.muted_until) > new Date();
            
            if (isMuted) {
              const unmuteBtn = document.createElement('button');
              unmuteBtn.innerHTML = '<img src="/images/unmute.png" alt="Unmute" style="width:16px;height:16px;">';
              unmuteBtn.title = 'Размутить';
              unmuteBtn.className = 'admin-action-btn';
              unmuteBtn.addEventListener('click', async (e) => {
                e.stopPropagation();
                try {
                  await api(`/api/groups/${groupId}/unmute`, {
                    method: 'POST',
                    body: JSON.stringify({ userId: member.id })
                  });
                  showGroupInfo(groupId, groupTitle);
                } catch (err) {
                  alert(err.message);
                }
              });
              actionsDiv.appendChild(unmuteBtn);
            } else {

              const muteBtn = document.createElement('button');
              muteBtn.className = 'admin-action-btn';
              muteBtn.title = 'Mute for 10 minutes';

              const muteImg = document.createElement('img');
              muteImg.src = '/images/mute.png';
              muteImg.alt = 'Mute';
              muteImg.style.width = '20px';
              muteImg.style.height = '20px';
              muteBtn.appendChild(muteImg);

              muteBtn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const minutes = 10; // фиксированная длительность
                try {
                  await api(`/api/groups/${groupId}/mute`, {
                    method: 'POST',
                    body: JSON.stringify({ userId: member.id, minutes })
                  });
                  showGroupInfo(groupId, groupTitle);
                } catch (err) {
                  alert(err.message);
                }
              });
              actionsDiv.appendChild(muteBtn);
            }
          }
          
          const canKick = (isOwner && member.role !== 'owner') || (isAdmin && member.role === 'member');
          if (canKick) {
            const kickBtn = document.createElement('button');
            kickBtn.title = 'Кикнуть';
            kickBtn.className = 'admin-action-btn';
            
            const kickImg = document.createElement('img');
            kickImg.src = '/images/kick.png';
            kickImg.alt = 'Kick';
            kickImg.style.width = '20px';
            kickImg.style.height = '20px';
            kickBtn.appendChild(kickImg);
            
            kickBtn.addEventListener('click', async (e) => {
              e.stopPropagation();
              if (!confirm(`Вы уверены, что хотите кикнуть ${member.username}?`)) return;
              try {
                await api(`/api/groups/${groupId}/kick/${member.id}`, {
                  method: 'DELETE'
                });
                showGroupInfo(groupId, groupTitle);
              } catch (err) {
                alert(err.message);
              }
            });
            actionsDiv.appendChild(kickBtn);
          }
        }
        
        if (actionsDiv.children.length > 0) {
          li.appendChild(actionsDiv);
        }
      }
      
      listEl.appendChild(li);
    });
    
    // Кнопка добавления участника
    const addBtn = $('btn-add-member');
    if (addBtn) {
      // В каналах показываем кнопку только админам
      if (isChannel && !isAdmin) {
        hide(addBtn);
      } else {
        show(addBtn);
        addBtn.dataset.groupId = groupId;
        addBtn.dataset.groupTitle = groupTitle;
      }
    }
    if (isOwner || isAdmin) {

      const existingInviteBtn = document.getElementById('group-invite-btn');
      if (existingInviteBtn) existingInviteBtn.remove();
      const inviteBtn = document.createElement('button');
      inviteBtn.textContent = '🔗 Создать ссылку-приглашение';
      inviteBtn.className = 'btn-primary';
      inviteBtn.style.marginTop = '1rem';
      inviteBtn.style.width = '100%';
      inviteBtn.id = 'group-invite-btn';
      inviteBtn.addEventListener('click', async () => {
        try {
          const res = await api(`/api/conversations/${groupId}/invite`, { method: 'POST' });
          // Показываем модалку со ссылкой
          showInviteModal(res.link);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      listEl.parentNode.appendChild(inviteBtn);
    }
    // Кнопка выхода из группы/канала (есть у всех)
    let leaveBtnContainer = document.getElementById('leave-group-container');
    if (!leaveBtnContainer) {
      leaveBtnContainer = document.createElement('div');
      leaveBtnContainer.id = 'leave-group-container';
      leaveBtnContainer.style.marginTop = '1.5rem';
      leaveBtnContainer.style.textAlign = 'center';
      listEl.parentNode.appendChild(leaveBtnContainer);
    }
    
    const oldLeaveBtn = document.getElementById('leave-group-btn');
    if (oldLeaveBtn) oldLeaveBtn.remove();
    
    const leaveBtn = document.createElement('button');
    leaveBtn.id = 'leave-group-btn';
    leaveBtn.innerHTML = '<img src="/images/leave.png" alt="Leave" style="width:20px; height:20px; vertical-align:middle;"> Покинуть ' + (isChannel ? 'канал' : 'группу');
    leaveBtn.style.width = '100%';
    leaveBtn.style.padding = '0.75rem';
    leaveBtn.style.backgroundColor = 'var(--danger)';
    leaveBtn.style.color = 'white';
    leaveBtn.style.border = 'none';
    leaveBtn.style.borderRadius = '6px';
    leaveBtn.style.cursor = 'pointer';
    leaveBtn.style.fontSize = '1rem';
    leaveBtn.style.fontWeight = '500';
    leaveBtn.style.transition = 'opacity 0.2s';
    
    leaveBtn.onmouseover = () => { leaveBtn.style.opacity = '0.9'; };
    leaveBtn.onmouseout = () => { leaveBtn.style.opacity = '1'; };
    
    leaveBtn.onclick = async () => {
      const type = isChannel ? 'канал' : 'группу';
      if (!confirm(`Вы уверены, что хотите покинуть ${type} "${groupTitle}"?`)) return;
      
      try {
        await api(`/api/groups/${groupId}/leave`, { method: 'POST' });
        
        hide(modal);
        
        if (state.currentConversationId === groupId) {
          state.currentConversationId = null;
          state.currentConversationIsGroup = false;
          state.currentConversationIsChannel = false;
          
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
        
        await loadConversationList();
        showToast(`Вы покинули ${type} "${groupTitle}"`, 'info');
        
      } catch (err) {
        alert('Ошибка при выходе: ' + err.message);
      }
    };
    
    leaveBtnContainer.appendChild(leaveBtn);
    
  } catch (err) {
    listEl.innerHTML = `<li style="color:var(--danger);">Не удалось загрузить участников</li>`;
  }
}

export function showGroupInfoButton(groupId, groupTitle) {
  const header = $('chat-header');
  if (!header) return;
  
  const oldBtn = document.getElementById('group-info-btn');
  if (oldBtn) oldBtn.remove();
  
  const btn = document.createElement('button');
  btn.id = 'group-info-btn';
  btn.innerHTML = '<img src="/images/info.png" alt="Group info" style="width:20px; height:20px;">';
  btn.style.marginLeft = 'auto';
  btn.style.background = 'none';
  btn.style.border = 'none';
  btn.style.color = 'var(--text-muted)';
  btn.style.fontSize = '1.2rem';
  btn.style.cursor = 'pointer';
  btn.style.padding = '0 10px';
  btn.style.minWidth = '44px';
  btn.style.minHeight = '44px';
  btn.title = 'Group info';
  
  btn.addEventListener('click', () => showGroupInfo(groupId, groupTitle));
  
  header.appendChild(btn);
  adjustChatMessagesPadding();
}

export function hideGroupInfoButton() {
  const btn = document.getElementById('group-info-btn');
  if (btn) btn.remove();
  adjustChatMessagesPadding();
}

if (modalGroupInfo) {
  modalGroupInfo.addEventListener('click', (e) => {
    if (e.target.id === 'modal-group-info') hide(modalGroupInfo);
  });
}

const btnAddMember = $('btn-add-member');
if (btnAddMember) {
  btnAddMember.addEventListener('click', async () => {
    const groupId = btnAddMember.dataset.groupId;
    const groupTitle = btnAddMember.dataset.groupTitle;
    
    if (!groupId) return;
    
    hide(modalGroupInfo);
    await loadFriendsToAdd(groupId, groupTitle);
    show(modalAddMember);
  });
}

export async function loadFriendsToAdd(groupId, groupTitle) {
  const list = $('add-member-list');
  if (!list) return;
  
  list.innerHTML = '<li style="color:var(--text-muted);">Loading...</li>';
  $('add-member-error').textContent = '';
  
  try {
    const [friends, group] = await Promise.all([
      api('/api/friends'),
      api(`/api/groups/${groupId}`)
    ]);
    
    const memberIds = group.participants.map(p => p.id);
    const availableFriends = friends.filter(f => !memberIds.includes(f.id));
    
    if (availableFriends.length === 0) {
      list.innerHTML = '<li style="color:var(--text-muted);">Все друзья уже в группе</li>';
      return;
    }
    
    list.innerHTML = '';
    availableFriends.forEach(friend => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = friend.name || friend.username;
      btn.style.width = '100%';
      btn.style.textAlign = 'left';
      btn.style.padding = '0.5rem 1rem';
      
      btn.addEventListener('click', async () => {
        try {
          await api(`/api/groups/${groupId}/members`, {
            method: 'POST',
            body: JSON.stringify({ userId: friend.id })
          });
          
          hide(modalAddMember);
          showGroupInfo(groupId, groupTitle);
        } catch (err) {
          $('add-member-error').textContent = err.message;
        }
      });
      
      li.appendChild(btn);
      list.appendChild(li);
    });
    
  } catch (err) {
    list.innerHTML = `<li style="color:var(--danger);">Не удалось загрузить друзей</li>`;
  }
}

if (modalAddMember) {
  modalAddMember.addEventListener('click', (e) => {
    if (e.target.id === 'modal-add-member') hide(modalAddMember);
  });
}


