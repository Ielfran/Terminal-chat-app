import express from 'express';
import * as authController from './modules/auth/auth.controller.js';
import * as sessionController from './modules/sessions/session.controller.js';
import rateLimiter from './middleware/rate-limiter.js';
import { requireAuth } from './middleware/auth.middleware.js';
import alertController from './modules/alerts/alert.controller.js';
import encryptionController from './modules/encryption/encryption.controller.js';
import userRepository from './modules/user/user.repository.js';

const app = express();

app.use(express.json());

// Request logging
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
app.get('/sessions',                          requireAuth, authController.getSessions);
app.get('/sessions/current',                  requireAuth, authController.getCurrentSession);
app.delete('/sessions/:sessionId',            requireAuth, authController.terminateSession);
app.post('/sessions/:sessionId/trust',        requireAuth, sessionController.trustDevice);
app.post('/sessions/cleanup',                 requireAuth, sessionController.cleanupOldSessions);
app.post('/sessions/cleanup-all',             requireAuth, sessionController.cleanupAllSessions);
app.post('/sessions/:sessionId/force-logout', requireAuth, sessionController.forceLogoutSession);
app.post('/admin/users/:userId/force-logout-all', requireAuth, sessionController.forceLogoutAllUserSessions);
app.post('/sessions/logout-all',              requireAuth, authController.logoutAll);

// ── Alert Routes ──────────────────────────────────────────────────────────────
app.get('/alerts/history',                    requireAuth, alertController.getAlertHistory);
app.get('/alerts/unread',                     requireAuth, alertController.getUnreadAlerts);
app.get('/alerts/stats',                      requireAuth, alertController.getAlertStats);
app.delete('/alerts',                         requireAuth, alertController.clearAlerts);
app.post('/alerts/:alertId/read',             requireAuth, alertController.markAlertAsRead);
app.post('/alerts/:alertId/respond',          requireAuth, alertController.respondToAlert);
app.post('/alerts/type/:alertType/respond',   requireAuth, alertController.respondToAlertByType);

// ── Encryption Routes ─────────────────────────────────────────────────────────
app.post('/encryption/init',               requireAuth, encryptionController.initEncryption);
app.post('/encryption/encrypt',            requireAuth, encryptionController.encrypt);
app.post('/encryption/decrypt',            requireAuth, encryptionController.decrypt);
app.get('/encryption/fingerprint',         requireAuth, encryptionController.getFingerprint);
app.post('/encryption/verify',             requireAuth, encryptionController.verify);

// Public key lookup — needed by client before encrypting each message
app.get('/encryption/public-key/:userId',  requireAuth, async (req, res) => {
  try {
    const publicKey = await userRepository.getPublicKey(req.params.userId);
    if (!publicKey) return res.status(404).json({ error: 'User has no public key' });
    res.json({ success: true, publicKey });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ── User listing — populates personal chat list in the client ─────────────────
app.get('/users', requireAuth, async (req, res) => {
  try {
    const users = await userRepository.getAllUsers();
    res.json({ success: true, users });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ── Health ────────────────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date(), uptime: process.uptime() });
});

// ── 404 / Error handlers ──────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

app.use((err, req, res, next) => {
  console.error('Server error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

export default app;