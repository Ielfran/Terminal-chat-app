import express from 'express';
import * as authController from './modules/auth/auth.controller.js';
import * as sessionController from './modules/sessions/session.controller.js';
import rateLimiter from './middleware/rate-limiter.js';
import { requireAuth } from './middleware/auth.middleware.js';

const app = express();

app.use(express.json());

// Request logging
app.use((req, res, next) => {
    console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
    next();
});

// Public Auth Routes
app.post('/register', rateLimiter.httpLimiter('register_ip'), authController.register);
app.post('/login', rateLimiter.httpLimiter('login_ip'), authController.login);
app.post('/refresh', rateLimiter.httpLimiter('api'), authController.refresh);

// Protected Auth Routes (require authentication)
app.post('/logout', requireAuth, authController.logout);
app.post('/logout-all', requireAuth, authController.logoutAll);
app.post('/verify', requireAuth, authController.verify);

// Session Management Routes (protected)
app.get('/sessions', requireAuth, authController.getSessions);
app.get('/sessions/current', requireAuth, authController.getCurrentSession);
app.delete('/sessions/:sessionId', requireAuth, authController.terminateSession);
app.post('/sessions/:sessionId/trust', requireAuth, sessionController.trustDevice);

app.post('/sessions/cleanup', requireAuth, sessionController.cleanupOldSessions);
app.post('/sessions/cleanup-all', requireAuth, sessionController.cleanupAllSessions);

app.post('/sessions/:sessionId/force-logout', requireAuth, sessionController.forceLogoutSession);
app.post('/admin/users/:userId/force-logout-all', requireAuth, sessionController.forceLogoutAllUserSessions);

// Add this alongside your other routes
app.post('/sessions/logout-all', requireAuth, authController.logoutAll);
app.post('/logout-all', requireAuth, authController.logoutAll);

app.get('/health', (req, res) => {
    res.json({ 
        status: 'ok', 
        timestamp: new Date(),
        uptime: process.uptime()
    });
});

// 404 handler
app.use((req, res) => {
    res.status(404).json({ error: 'Route not found' });
});

// Error handler
app.use((err, req, res, next) => {
    console.error('Server error:', err);
    res.status(500).json({ error: 'Internal server error' });
});

export default app;