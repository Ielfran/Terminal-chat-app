// src/crypto/keyExchange.js - Using only Node.js built-in crypto
import crypto from 'crypto';

class KeyExchange {
  constructor() {
    this.sessions = new Map();
    
    // Clean up old sessions every hour
    setInterval(() => this.cleanupOldSessions(), 3600000);
  }

  /**
   * Generate ephemeral key pair using ECDH with prime256v1 curve
   */
  generateEphemeralKeyPair() {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    
    return {
      publicKey: ecdh.getPublicKey(),
      privateKey: ecdh.getPrivateKey()
    };
  }

  /**
   * Compute shared secret using ECDH
   */
  computeSharedSecret(myPrivateKey, theirPublicKey) {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.setPrivateKey(myPrivateKey);
    return ecdh.computeSecret(theirPublicKey);
  }

  /**
   * Derive session key from shared secret using PBKDF2
   */
  deriveSessionKey(sharedSecret, salt) {
    return crypto.pbkdf2Sync(sharedSecret, salt, 100000, 32, 'sha256');
  }

  /**
   * Start a new encrypted session
   */
  startSession(userId, targetUserId) {
    const sessionId = `session_${userId}_${targetUserId}_${Date.now()}`;
    const { publicKey, privateKey } = this.generateEphemeralKeyPair();
    
    const session = {
      id: sessionId,
      myPrivateKey: privateKey,
      myPublicKey: publicKey,
      sharedSecret: null,
      sessionKey: null,
      createdAt: new Date(),
      lastUsed: new Date()
    };
    
    this.sessions.set(sessionId, session);
    
    return {
      sessionId,
      publicKey: publicKey.toString('base64'),
      userId,
      targetUserId
    };
  }

  /**
   * Complete key exchange with peer's public key
   */
  completeExchange(sessionId, peerPublicKeyBase64) {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new Error('Session not found');
    }
    
    const peerPublicKey = Buffer.from(peerPublicKeyBase64, 'base64');
    const sharedSecret = this.computeSharedSecret(session.myPrivateKey, peerPublicKey);
    
    const salt = `${sessionId}_${Date.now()}`;
    const sessionKey = this.deriveSessionKey(sharedSecret, salt);
    
    session.sharedSecret = sharedSecret;
    session.sessionKey = sessionKey;
    session.lastUsed = new Date();
    
    return sessionKey;
  }

  /**
   * Get active session key
   */
  getSessionKey(sessionId) {
    const session = this.sessions.get(sessionId);
    if (session && session.sessionKey) {
      session.lastUsed = new Date();
      return session.sessionKey;
    }
    return null;
  }

  /**
   * End session
   */
  endSession(sessionId) {
    this.sessions.delete(sessionId);
  }

  /**
   * Clean up old sessions (older than 1 hour)
   */
  cleanupOldSessions() {
    const oneHourAgo = Date.now() - 60 * 60 * 1000;
    let cleaned = 0;
    
    for (const [id, session] of this.sessions) {
      if (session.lastUsed.getTime() < oneHourAgo) {
        this.sessions.delete(id);
        cleaned++;
      }
    }
    
    if (cleaned > 0) {
      console.log(`🧹 Cleaned up ${cleaned} expired encryption sessions`);
    }
  }

  /**
   * Get session statistics
   */
  getStats() {
    return {
      activeSessions: this.sessions.size,
      sessions: Array.from(this.sessions.keys())
    };
  }
}

export default new KeyExchange();