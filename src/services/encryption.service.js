import keyManager from '../crypto/keyManager.js';
import messageEncryption from '../crypto/messageEncryption.js';
import userRepository from '../modules/user/user.repository.js';

class EncryptionService {

  // ── Key generation helpers ──────────────────────────────────────────────────

  /**
   * Generate a fresh RSA key pair, encrypt the private key with the user's
   * password, and persist everything to MongoDB.
   *
   * The server never stores a plaintext private key — the blob in MongoDB is
   * already AES-256-GCM encrypted by KeyManager.encryptWithPassword before it
   * is written.
   */
  async _generateAndStoreKeys(userId, password) {
    const { publicKey, privateKey } = await keyManager.generateRSAKeyPair();
    const fingerprint = keyManager.generateFingerprint(publicKey);

    // Encrypt private key and load it into the in-memory keyStorage map
    keyManager.storePrivateKey(userId, privateKey, password);

    // Persist the encrypted blob to MongoDB so it survives server restarts
    const encryptedBlob = keyManager.keyStorage.get(`private_${userId}`);
    await userRepository.storeEncryptedPrivateKey(userId, encryptedBlob);

    // Store the public key and fingerprint in the users collection
    await userRepository.storePublicKey(userId, publicKey);
    await userRepository.updateUser(userId, { keyFingerprint: fingerprint });

    console.log(`✅ Encryption keys generated for user ${userId}`);
    console.log(`🔑 Key fingerprint: ${fingerprint}`);
  }

  // ── Public API ──────────────────────────────────────────────────────────────

  /**
   * Initialize encryption keys on login.
   *
   * Called every login so that the in-memory keyStorage map is always
   * populated, even after a server restart that cleared it.
   *
   * Flow:
   *   1. Check if the user already has a public key in MongoDB.
   *   2a. Yes → reload the encrypted private key blob from MongoDB into
   *       keyStorage so retrievePrivateKey() works without regenerating.
   *   2b. No persisted blob (old account) → regenerate the key pair.
   *   3. No keys at all → generate for the first time.
   */
  async initializeUserKeys(userId, password) {
    try {
      const existingPublicKey = await userRepository.getPublicKey(userId);

      if (existingPublicKey) {
        // Keys already exist — reload the private key blob into memory
        const encryptedBlob = await userRepository.getEncryptedPrivateKey(userId);

        if (encryptedBlob) {
          keyManager.keyStorage.set(`private_${userId}`, encryptedBlob);
          console.log(`✅ Private key restored from DB for user ${userId}`);
        } else {
          // No blob persisted (pre-fix account) — regenerate and persist
          console.log('⚠️ No persisted private key found — regenerating key pair...');
          await this._generateAndStoreKeys(userId, password);
        }

        return true;
      }

      // First time — generate everything from scratch
      await this._generateAndStoreKeys(userId, password);
      return true;
    } catch (error) {
      console.error('Error initializing encryption keys:', error);
      return false;
    }
  }

  /**
   * Return the stored public key for a user (used by others to encrypt
   * messages destined for that user).
   */
  async getUserPublicKey(userId) {
    return await userRepository.getPublicKey(userId);
  }

  /**
   * Return the key fingerprint for a user (used for out-of-band verification).
   */
  async getUserFingerprint(userId) {
    return await userRepository.getKeyFingerprint(userId);
  }

  /**
   * Encrypt a plaintext message for a specific recipient.
   * Fetches the recipient's public key from MongoDB.
   */
  async encryptForRecipient(message, recipientUserId) {
    const recipientPublicKey = await this.getUserPublicKey(recipientUserId);
    if (!recipientPublicKey) {
      throw new Error('Recipient has no encryption keys');
    }
    return messageEncryption.encryptMessage(message, recipientPublicKey);
  }

  /**
   * Decrypt an encrypted bundle using a user's private key.
   * The private key is retrieved from the in-memory keyStorage map — it must
   * have been loaded there by initializeUserKeys() during login.
   */
  async decryptMessage(encryptedBundle, userId, password) {
    const privateKey = keyManager.retrievePrivateKey(userId, password);
    if (!privateKey) {
      throw new Error('Private key not found — please re-login to restore your key');
    }
    return messageEncryption.decryptMessage(encryptedBundle, privateKey);
  }

  /**
   * Verify that a contact's key fingerprint matches what is stored in MongoDB.
   * Used for out-of-band identity verification.
   */
  async verifyKeyFingerprint(userId, expectedFingerprint) {
    const actualFingerprint = await this.getUserFingerprint(userId);
    return actualFingerprint === expectedFingerprint;
  }
}

export default new EncryptionService();