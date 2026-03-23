// src/app.js
import express from 'express';
import * as authController from './modules/auth/auth.controller.js';
import * as sessionController from './modules/sessions/session.controller.js';
import rateLimiter from './middleware/rate-limiter.js';
import { requireAuth } from './middleware/auth.middleware.js';
import alertController from './modules/alerts/alert.controller.js';
import encryptionController from './modules/encryption/encryption.controller.js';
import userRepository from './modules/user/user.repository.js';
import messageRepository from './modules/message/message.repository.js';
import fileController from './modules/files/file.controller.js';

const app = express();

app.use(express.json());

app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
  next();
});

// ── Public Auth Routes ────────────────────────────────────────────────────────
app.post('/register', rateLimiter.httpLimiter('register_ip'), authController.register);
app.post('/login',    rateLimiter.httpLimiter('login_ip'),    authController.login);
app.post('/refresh',  rateLimiter.httpLimiter('api'),         authController.refresh);

// ── Protected Auth Routes ─────────────────────────────────────────────────────
app.post('/logout',     requireAuth, authController.logout);
app.post('/logout-all', requireAuth, authController.logoutAll);
app.post('/verify',     requireAuth, authController.verify);

// ── Session Management Routes ─────────────────────────────────────────────────
app.get('/sessions',                               requireAuth, authController.getSessions);
app.get('/sessions/current',                       requireAuth, authController.getCurrentSession);
app.delete('/sessions/:sessionId',                 requireAuth, authController.terminateSession);
app.post('/sessions/:sessionId/trust',             requireAuth, sessionController.trustDevice);
app.post('/sessions/cleanup',                      requireAuth, sessionController.cleanupOldSessions);
app.post('/sessions/cleanup-all',                  requireAuth, sessionController.cleanupAllSessions);
app.post('/sessions/:sessionId/force-logout',      requireAuth, sessionController.forceLogoutSession);
app.post('/admin/users/:userId/force-logout-all',  requireAuth, sessionController.forceLogoutAllUserSessions);
app.post('/sessions/logout-all',                   requireAuth, authController.logoutAll);

// ── Alert Routes ──────────────────────────────────────────────────────────────
app.get('/alerts/history',                    requireAuth, alertController.getAlertHistory);
app.get('/alerts/unread',                     requireAuth, alertController.getUnreadAlerts);
app.get('/alerts/stats',                      requireAuth, alertController.getAlertStats);
app.delete('/alerts',                         requireAuth, alertController.clearAlerts);
app.post('/alerts/:alertId/read',             requireAuth, alertController.markAlertAsRead);
app.post('/alerts/:alertId/respond',          requireAuth, alertController.respondToAlert);
app.post('/alerts/type/:alertType/respond',   requireAuth, alertController.respondToAlertByType);

// ── Encryption Routes ─────────────────────────────────────────────────────────
app.post('/encryption/init',              requireAuth, encryptionController.initEncryption);
app.post('/encryption/encrypt',           requireAuth, encryptionController.encrypt);
app.post('/encryption/decrypt',           requireAuth, encryptionController.decrypt);
app.get('/encryption/fingerprint',        requireAuth, encryptionController.getFingerprint);
app.post('/encryption/verify',            requireAuth, encryptionController.verify);

// File Sharing Routes
app.post('/files/upload', requireAuth, fileController.uploadFile);
app.get('/files/download/:shareCode', requireAuth, fileController.downloadFile);
app.get('/files/info/:shareCode', requireAuth, fileController.getFileInfo);
app.get('/files/preview/:fileId', requireAuth, fileController.getFilePreview);
app.get('/files/chat/:chatId/:chatType', requireAuth, fileController.getChatFiles);
app.get('/files/user', requireAuth, fileController.getUserFiles);
app.delete('/files/:fileId', requireAuth, fileController.deleteFile);

// Public key lookup — needed by client before encrypting each message
app.get('/encryption/public-key/:userId', requireAuth, async (req, res) => {
  try {
    const publicKey = await userRepository.getPublicKey(req.params.userId);
    if (!publicKey) return res.status(404).json({ error: 'User has no public key' });
    res.json({ success: true, publicKey });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ── User listing ──────────────────────────────────────────────────────────────
app.get('/users', requireAuth, async (req, res) => {
  try {
    const users = await userRepository.getAllUsers();
    res.json({ success: true, users });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ── Server-side search (room / group plain-text messages) ─────────────────────
//
// GET /search
//   q        — search term
//   chatId   — restrict to a specific chat
//   chatType — room | group | personal
//   sender   — filter by sender name (partial, case-insensitive)
//   from     — ISO date, earliest message
//   to       — ISO date, latest message
//   limit    — max results (default 20, max 50)
//
// NOTE: personal chat messages are encrypted (content: null) and are
// intentionally not returned here. The client fetches them via
// GET /chat/:chatId/messages and decrypts them locally.
app.get('/search', requireAuth, async (req, res) => {
  try {
    const { q, chatId, chatType, sender, from, to, limit: rawLimit } = req.query;
    const limit = Math.min(parseInt(rawLimit) || 20, 50);

    if (!q && !sender && !from && !to) {
      return res.status(400).json({
        error: 'Provide at least one search parameter: q, sender, from, or to'
      });
    }

    const results = await messageRepository.searchMessages(q || '', {
      chatId, chatType, sender, from, to, limit
    });

    const formatted = results.map(msg => ({
      id:        msg._id.toString(),
      content:   msg.content,
      sender:    msg.senderName,
      senderId:  msg.senderId?.toString(),
      chatId:    msg.chatId,
      chatType:  msg.chatType,
      createdAt: msg.createdAt,
      date:      new Date(msg.createdAt).toLocaleDateString('en-US', {
        month: 'short', day: 'numeric', year: 'numeric'
      }),
      time:      new Date(msg.createdAt).toLocaleTimeString('en-US', {
        hour: '2-digit', minute: '2-digit'
      })
    }));

    res.json({ success: true, query: q || null, total: formatted.length, results: formatted });
  } catch (err) {
    console.error('Search error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Chat message fetch for client-side decryption search ─────────────────────
//
// GET /chat/:chatId/messages
//
// Returns ALL messages for a chat (including encrypted ones) so the client
// can decrypt them locally and search through the plaintext.
//
// Query params:
//   chatType — required: personal | group | room
//   from     — ISO date (optional) — filter to this date range
//   to       — ISO date (optional)
//   limit    — max messages to return (default 500, max 1000)
//
// Security: the user must be a participant of the chat.
// For a personal chat the chatId is a sorted-pair of the two user IDs
// (e.g. "userId1_userId2"), so we verify the requesting user is one of them.
// For group chats we rely on the fact that only authenticated users can call
// this endpoint (requireAuth) — add group membership checks if needed.
app.get('/chat/:chatId/messages', requireAuth, async (req, res) => {
  try {
    const { chatId } = req.params;
    const { chatType, from, to, limit: rawLimit } = req.query;
    const requestingUserId = req.user.id.toString();

    if (!chatType) {
      return res.status(400).json({ error: 'chatType is required' });
    }

    // For personal chats, verify the requesting user is actually a participant
    if (chatType === 'personal') {
      const userIds = chatId.split('_');
      if (!userIds.includes(requestingUserId)) {
        return res.status(403).json({ error: 'You are not a participant of this chat' });
      }
    }

    const limit = Math.min(parseInt(rawLimit) || 500, 1000);

    const messages = await messageRepository.getAllChatMessages(
      chatId,
      chatType,
      limit,
      { from, to }
    );

    // Return the full message documents so the client can pick the correct
    // encrypted bundle (encryptedContent vs encryptedContentForSender).
    const formatted = messages.map(msg => ({
      id:                        msg._id.toString(),
      senderId:                  msg.senderId?.toString(),
      senderName:                msg.senderName,
      chatId:                    msg.chatId,
      chatType:                  msg.chatType,
      isEncrypted:               msg.isEncrypted || false,
      content:                   msg.content || null,
      encryptedContent:          msg.encryptedContent || null,
      encryptedContentForSender: msg.encryptedContentForSender || null,
      createdAt:                 msg.createdAt,
      date: new Date(msg.createdAt).toLocaleDateString('en-US', {
        month: 'short', day: 'numeric', year: 'numeric'
      }),
      time: new Date(msg.createdAt).toLocaleTimeString('en-US', {
        hour: '2-digit', minute: '2-digit'
      })
    }));

    res.json({ success: true, chatId, chatType, total: formatted.length, messages: formatted });
  } catch (err) {
    console.error('Chat messages fetch error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Search suggestions ────────────────────────────────────────────────────────
app.get('/search/suggestions', requireAuth, async (req, res) => {
  try {
    const { q, chatId, limit } = req.query;

    if (!q || q.trim().length < 2) {
      return res.json({ success: true, suggestions: [] });
    }

    const suggestions = await messageRepository.getSearchSuggestions(
      q.trim(),
      chatId || null,
      Math.min(parseInt(limit) || 5, 10)
    );

    res.json({ success: true, suggestions });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Health ────────────────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date(), uptime: process.uptime() });
});

// ── 404 handler — MUST BE LAST ────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

app.use((err, req, res, next) => {
  console.error('Server error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

export default app;