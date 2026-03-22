// src/crypto/keyManager.js
import crypto from 'crypto';
import forge from 'node-forge';

class KeyManager {
  constructor() {
    this.keyStorage = new Map(); // In-memory for demo (use secure storage in production)
  }

  /**
   * Generate RSA key pair (2048-bit)
   * @returns {Promise<{publicKey: string, privateKey: string}>}
   */
  async generateRSAKeyPair() {
    return new Promise((resolve, reject) => {
      forge.pki.rsa.generateKeyPair({ bits: 2048, workers: 2 }, (err, keypair) => {
        if (err) {
          reject(err);
          return;
        }
        
        const publicKey = forge.pki.publicKeyToPem(keypair.publicKey);
        const privateKey = forge.pki.privateKeyToPem(keypair.privateKey);
        
        resolve({ publicKey, privateKey });
      });
    });
  }

  /**
   * Generate session key (AES-256)
   * @returns {Buffer}
   */
  generateSessionKey() {
    return crypto.randomBytes(32); // 256 bits
  }

  /**
   * Generate initialization vector (IV)
   * @returns {Buffer}
   */
  generateIV() {
    return crypto.randomBytes(16); // 128 bits for AES-GCM
  }

  /**
   * Encrypt data with RSA public key
   * @param {string} data - Data to encrypt
   * @param {string} publicKeyPem - Recipient's public key
   * @returns {string} Encrypted data (base64)
   */
  encryptWithPublicKey(data, publicKeyPem) {
    const publicKey = forge.pki.publicKeyFromPem(publicKeyPem);
    const encrypted = publicKey.encrypt(data);
    return forge.util.encode64(encrypted);
  }

  /**
   * Decrypt data with RSA private key
   * @param {string} encryptedData - Base64 encrypted data
   * @param {string} privateKeyPem - Recipient's private key
   * @returns {string} Decrypted data
   */
  decryptWithPrivateKey(encryptedData, privateKeyPem) {
    const privateKey = forge.pki.privateKeyFromPem(privateKeyPem);
    const encrypted = forge.util.decode64(encryptedData);
    return privateKey.decrypt(encrypted);
  }

  /**
   * Encrypt message with AES-256-GCM
   * @param {string} message - Plain text message
   * @param {Buffer} sessionKey - AES session key
   * @returns {{encrypted: string, iv: string, authTag: string}}
   */
  encryptMessage(message, sessionKey) {
    const iv = this.generateIV();
    const cipher = crypto.createCipheriv('aes-256-gcm', sessionKey, iv);
    
    let encrypted = cipher.update(message, 'utf8', 'base64');
    encrypted += cipher.final('base64');
    
    const authTag = cipher.getAuthTag();
    
    return {
      encrypted,
      iv: iv.toString('base64'),
      authTag: authTag.toString('base64')
    };
  }

  /**
   * Decrypt message with AES-256-GCM
   * @param {string} encryptedMessage - Base64 encrypted message
   * @param {string} ivBase64 - Base64 IV
   * @param {string} authTagBase64 - Base64 auth tag
   * @param {Buffer} sessionKey - AES session key
   * @returns {string} Decrypted message
   */
  decryptMessage(encryptedMessage, ivBase64, authTagBase64, sessionKey) {
    const iv = Buffer.from(ivBase64, 'base64');
    const authTag = Buffer.from(authTagBase64, 'base64');
    
    const decipher = crypto.createDecipheriv('aes-256-gcm', sessionKey, iv);
    decipher.setAuthTag(authTag);
    
    let decrypted = decipher.update(encryptedMessage, 'base64', 'utf8');
    decrypted += decipher.final('utf8');
    
    return decrypted;
  }

  /**
   * Generate key fingerprint (for verification)
   * @param {string} publicKeyPem
   * @returns {string} Fingerprint
   */
  generateFingerprint(publicKeyPem) {
    const hash = crypto.createHash('sha256');
    hash.update(publicKeyPem);
    const fingerprint = hash.digest('hex');
    
    // Format as groups of 2 characters
    return fingerprint.match(/.{1,2}/g).join(':').toUpperCase();
  }

  /**
   * Store user's private key (encrypted with password)
   * @param {string} userId
   * @param {string} privateKeyPem
   * @param {string} password
   */
  storePrivateKey(userId, privateKeyPem, password) {
    const encrypted = this.encryptWithPassword(privateKeyPem, password);
    this.keyStorage.set(`private_${userId}`, encrypted);
    return encrypted;
  }

  /**
   * Retrieve user's private key
   * @param {string} userId
   * @param {string} password
   * @returns {string} Decrypted private key
   */
  retrievePrivateKey(userId, password) {
    const encrypted = this.keyStorage.get(`private_${userId}`);
    if (!encrypted) return null;
    return this.decryptWithPassword(encrypted, password);
  }

  /**
   * Encrypt data with password (for local storage)
   * @param {string} data
   * @param {string} password
   * @returns {string} Encrypted data
   */
  encryptWithPassword(data, password) {
    const salt = crypto.randomBytes(16);
    const key = crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha256');
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    
    let encrypted = cipher.update(data, 'utf8', 'base64');
    encrypted += cipher.final('base64');
    const authTag = cipher.getAuthTag();
    
    return JSON.stringify({
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      encrypted,
      authTag: authTag.toString('base64')
    });
  }

  /**
   * Decrypt data with password
   * @param {string} encryptedData
   * @param {string} password
   * @returns {string} Decrypted data
   */
  decryptWithPassword(encryptedData, password) {
    const { salt, iv, encrypted, authTag } = JSON.parse(encryptedData);
    const key = crypto.pbkdf2Sync(password, Buffer.from(salt, 'base64'), 100000, 32, 'sha256');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(authTag, 'base64'));
    
    let decrypted = decipher.update(encrypted, 'base64', 'utf8');
    decrypted += decipher.final('utf8');
    
    return decrypted;
  }
}

export default new KeyManager();