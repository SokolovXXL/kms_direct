// ==========================================
// Application State & Shared DOM Constants
// ==========================================

export const API = window.location.origin;

export const state = {
  pendingFiles: [],
  currentUser: JSON.parse(localStorage.getItem('user') || 'null'),
  currentConversationId: null,
  eventSource: null,
  unreadByConvo: {},
  conversationListCache: [],
  isAtBottom: true,
  currentConversationIsGroup: false,
  callActive: false,
  localStream: null,
  peerConnections: new Map(), // userId -> RTCPeerConnection
  remoteStreams: new Map(),   // userId -> MediaStream
  signalingChannel: null,
  currentCallId: null,
  currentCallConversationId: null, // ID чата, в котором идёт звонок
  remoteAudioElements: new Map(),   // userId -> HTMLAudioElement
  currentConversationIsChannel: false,
  creatingChannel: false, // флаг для модалки создания канала
  currentReplyTo: null, // { id, text, senderName }

  // UI refs & transient state
  scrollDownBtn: null,
  filePreviewList: null,
  fileTypeMenu: null,
  currentFileInputAccept: 'image/*,video/*', // по умолчанию фото/видео
  typingTimeouts: {}, // userId -> setTimeout
  typingTimeout: null,
  lastTypingSent: 0,
  contextMenu: null,
  currentContextMessage: null,
  longPressTimer: null,
  longPressTarget: null,
  longPressStartX: 0,
  longPressStartY: 0,
  currentReactionMessage: null,
  audioUnlocked: false,
};

export const $ = (id) => document.getElementById(id);

export const isMobile = () => window.innerWidth <= 768;

export function show(el) {
  if (el) el.classList.remove('hidden');
}

export function hide(el) {
  if (el) el.classList.add('hidden');
}

export const vapidMeta = document.querySelector('meta[name="vapid-public-key"]');
export const publicVapidKey = vapidMeta ? vapidMeta.content : null;

export const replyPreview = document.getElementById('reply-preview');
export const replySenderName = document.getElementById('reply-sender-name');
export const replyTextSpan = document.getElementById('reply-text');
export const replyCancel = document.getElementById('reply-cancel');
export const chatHeader = document.getElementById('chat-header');

export const TYPING_INTERVAL = 3000; // мс
export const MAX_FILE_SIZE = 1024 * 1024 * 1024; // 1 GB

export const EMOJIS = [
  { code: 'like', img: 'like.png', display: '👍' },
  { code: 'heart', img: 'heart.png', display: '❤️' },
  { code: 'laugh', img: 'laugh.png', display: '😂' },
  { code: 'wow', img: 'wow.png', display: '😮' },
  { code: 'sad', img: 'sad.png', display: '😢' },
  { code: 'angry', img: 'angry.png', display: '😠' }
];
