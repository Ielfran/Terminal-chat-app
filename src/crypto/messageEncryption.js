// src/crypto/messageEncryption.js
import keyManager from './keyManager.js';
import keyExchange from './keyExchange.js';

class MessageEncryption {
  /**
   * Encrypt a message for a recipient
   * @param {string} message - Plain text message
   * @param {string} recipientPublicKey - Recipient's RSA public key
   * @returns {Object} Encrypted message bundle
   */
  encryptMessage(message, recipientPublicKey) {
    // 1. Generate ephemeral session key
    const sessionKey = keyManager.generateSessionKey();
    
    // 2. Encrypt the session key with recipient's public key
    const encryptedSessionKey = keyManager.encryptWithPublicKey(
      sessionKey.toString('base64'),
      recipientPublicKey
    );
    
    // 3. Encrypt the actual message with the session key
    const encryptedMessage = keyManager.encryptMessage(message, sessionKey);
    
    return {
      version: '1.0',
      algorithm: 'AES-256-GCM',
      encryptedSessionKey,
      encrypted: encryptedMessage.encrypted,
      iv: encryptedMessage.iv,
      authTag: encryptedMessage.authTag,
      timestamp: new Date().toISOString()
    };
  }

  /**
   * Decrypt a message using private key
   * @param {Object} encryptedBundle - Encrypted message bundle
   * @param {string} privateKeyPem - Recipient's RSA private key
   * @returns {string} Decrypted message
   */
  decryptMessage(encryptedBundle, privateKeyPem) {
    try {
      // 1. Decrypt the session key
      const sessionKeyBase64 = keyManager.decryptWithPrivateKey(
        encryptedBundle.encryptedSessionKey,
        privateKeyPem
      );
      const sessionKey = Buffer.from(sessionKeyBase64, 'base64');
      
      // 2. Decrypt the message
      const decrypted = keyManager.decryptMessage(
        encryptedBundle.encrypted,
        encryptedBundle.iv,
        encryptedBundle.authTag,
        sessionKey
      );
      
      return decrypted;
    } catch (error) {
      console.error('Decryption failed:', error);
      return null;
    }
  }

  /**
   * Create a key exchange request
   * @param {string} userId
   * @param {string} targetUserId
   * @returns {Object} Key exchange request
   */
  createKeyExchangeRequest(userId, targetUserId) {
    const session = keyExchange.startSession(userId, targetUserId);
    
    return {
      type: 'KEY_EXCHANGE_REQUEST',
      from: userId,
      to: targetUserId,
      sessionId: session.sessionId,
      publicKey: session.publicKey,
      timestamp: new Date().toISOString()
    };
  }

  /**
   * Process key exchange response
   * @param {string} sessionId
   * @param {string} peerPublicKeyBase64
   * @returns {Buffer} Session key
   */
  processKeyExchangeResponse(sessionId, peerPublicKeyBase64) {
    return keyExchange.completeExchange(sessionId, peerPublicKeyBase64);
  }

  /**
   * Encrypt message with existing session
   * @param {string} message
   * @param {string} sessionId
   * @returns {Object} Encrypted message
   */
  encryptWithSession(message, sessionId) {
    const sessionKey = keyExchange.getSessionKey(sessionId);
    if (!sessionKey) {
      throw new Error('No active session');
    }
    
    const encrypted = keyManager.encryptMessage(message, sessionKey);
    
    return {
      type: 'ENCRYPTED_MESSAGE',
      sessionId,
      encrypted: encrypted.encrypted,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      timestamp: new Date().toISOString()
    };
  }

  /**
   * Decrypt message with existing session
   * @param {Object} encryptedMessage
   * @param {string} sessionId
   * @returns {string} Decrypted message
   */
  decryptWithSession(encryptedMessage, sessionId) {
    const sessionKey = keyExchange.getSessionKey(sessionId);
    if (!sessionKey) {
      throw new Error('No active session');
    }
    
    return keyManager.decryptMessage(
      encryptedMessage.encrypted,
      encryptedMessage.iv,
      encryptedMessage.authTag,
      sessionKey
    );
  }
}

export default new MessageEncryption();