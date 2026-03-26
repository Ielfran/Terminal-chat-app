// src/config/webrtc.config.js
export const webrtcConfig = {
  iceServers: [
    { urls: 'stun:stun.cloudflare.com:3478' },     // faster globally in 2025+
    { urls: 'stun:stun.l.google.com:19302' },       // fallback
  ],
  iceCandidatePoolSize: 10,
};