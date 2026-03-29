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
import callController from './modules/calls/call.controller.js';
import aiController from './modules/ai/ai.controller.js';
import { fileURLToPath } from 'url';
import path from 'path';

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));

app.use(express.json());

app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
  next();
});

// ── Static files — serves public/call.html at /call ──────────────────────────
app.use(express.static(path.join(__dirname, '../public')));

// ── Call browser popup route ──────────────────────────────────────────────────
// Must be BEFORE the 404 handler. Serves the WebRTC call UI HTML page.
app.get('/call', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/call.html'));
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

// ── File Sharing Routes ───────────────────────────────────────────────────────
app.post('/files/upload',                  requireAuth, fileController.uploadFile);
app.get('/files/download/:shareCode',      requireAuth, fileController.downloadFile);
app.get('/files/info/:shareCode',          requireAuth, fileController.getFileInfo);
app.get('/files/preview/:fileId',          requireAuth, fileController.getFilePreview);
app.get('/files/chat/:chatId/:chatType',   requireAuth, fileController.getChatFiles);
app.get('/files/user',                     requireAuth, fileController.getUserFiles);
app.delete('/files/:fileId',              requireAuth, fileController.deleteFile);

// ── Call Routes ───────────────────────────────────────────────────────────────
app.post('/calls/initiate',           requireAuth, callController.initiateCall);
app.post('/calls/:callId/accept',     requireAuth, callController.acceptCall);
app.post('/calls/:callId/reject',     requireAuth, callController.rejectCall);
app.post('/calls/:callId/end',        requireAuth, callController.endCall);
app.get('/calls/history',             requireAuth, callController.getCallHistory);

// ── AI Routes ──────────────────────────────────────────────────────────────
app.post('/ai/reset', requireAuth, aiController.resetConversation);
app.get('/ai/stats/:chatId', requireAuth, aiController.getStats);
app.get('/ai/status', requireAuth, aiController.getStatus);
app.get('/ai/history/:chatId', requireAuth, aiController.getHistory);
app.get('/ai/settings', requireAuth, aiController.getSettings);
app.put('/ai/settings', requireAuth, aiController.updateSettings);
app.get('/ai/models', requireAuth, aiController.getModels);
app.get('/ai/stats', requireAuth, aiController.getStats);
app.post('/ai/stream/:streamId/cancel', requireAuth, aiController.cancelStream)

// ── Public key lookup ─────────────────────────────────────────────────────────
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
app.get('/chat/:chatId/messages', requireAuth, async (req, res) => {
  try {
    const { chatId } = req.params;
    const { chatType, from, to, limit: rawLimit } = req.query;
    const requestingUserId = req.user.id.toString();

    if (!chatType) {
      return res.status(400).json({ error: 'chatType is required' });
    }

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