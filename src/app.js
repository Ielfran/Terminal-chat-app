import express from 'express';
import * as authController from './modules/auth/auth.controller.js';
import rateLimiter from './middleware/rate-limiter.js';
const app = express();

app.use(express.json());

app.use((req, res, next) => {
    console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
    next();
});

app.post('/register', rateLimiter.httpLimiter('register_ip'), authController.register);
app.post('/login', rateLimiter.httpLimiter('login_ip'),authController.login);
app.post('/verify', rateLimiter.httpLimiter('api'),authController.verify);

app.get('/health', (req, res) => {
    res.json({ 
        status: 'ok', 
        timestamp: new Date(),
        uptime: process.uptime()
    });
});

app.use((req, res) => {
    res.status(404).json({ error: 'Route not found' });
});

app.use((err, req, res, next) => {
    console.error('Server error:', err);
    res.status(500).json({ error: 'Internal server error' });
});

export default app;