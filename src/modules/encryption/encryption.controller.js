import encryptionService from '../../services/encryption.service.js';
import keyManager from '../../crypto/keyManager.js';
import messageEncryption from '../../crypto/messageEncryption.js';
import userRepository from '../user/user.repository.js';

// ── Init ──────────────────────────────────────────────────────────────────────

/**
 * POST /encryption/init
 *
 * Called immediately after login (with accessToken already set).
 * Generates or restores the user's RSA key pair, then returns the
 * public key, private key, and fingerprint to the client.
 *
 * NOTE: Returning the private key over the wire is only acceptable here
 * because the terminal client has no local crypto capability and uses the
 * server as a crypto proxy for this demo. In a production web/mobile client
 * the private key would be generated on-device and never leave it.
 */
export const initEncryption = async (req, res) => {
  try {
    const userId   = req.user.id;
    const { password } = req.body;

    if (!password) {
      return res.status(400).json({ error: 'Password is required to initialize encryption' });
    }

    const success = await encryptionService.initializeUserKeys(userId, password);

    if (!success) {
      return res.status(500).json({ error: 'Failed to initialize encryption' });
    }

    const publicKey   = await encryptionService.getUserPublicKey(userId);
    const fingerprint = await encryptionService.getUserFingerprint(userId);
    const privateKey  = keyManager.retrievePrivateKey(userId, password);

    if (!privateKey) {
      return res.status(500).json({ error: 'Failed to retrieve private key after initialization' });
    }

    res.json({
      success: true,
      publicKey,
      privateKey,
      fingerprint,
      message: 'Encryption initialized successfully'
    });
  } catch (error) {
    console.error('Error initializing encryption:', error);
    res.status(500).json({ error: error.message });
  }
};

// ── Encrypt ───────────────────────────────────────────────────────────────────

/**
 * POST /encryption/encrypt
 * Body: { message, recipientId }
 *
 * Encrypts a plaintext message with the recipient's public key.
 * The client calls this once per recipient (and once more for itself
 * to create the selfContent bundle for history decryption).
 */
export const encrypt = async (req, res) => {
  try {
    const { message, recipientId } = req.body;

    if (!message || !recipientId) {
      return res.status(400).json({ error: 'message and recipientId are required' });
    }

    const recipientPublicKey = await encryptionService.getUserPublicKey(recipientId);
    if (!recipientPublicKey) {
      return res.status(400).json({ error: 'Recipient has no encryption keys' });
    }

    const encryptedBundle = messageEncryption.encryptMessage(message, recipientPublicKey);

    res.json({ success: true, encryptedBundle });
  } catch (error) {
    console.error('Error encrypting message:', error);
    res.status(500).json({ error: error.message });
  }
};

// ── Decrypt ───────────────────────────────────────────────────────────────────

/**
 * POST /encryption/decrypt
 * Body: { encryptedBundle, password }
 *
 * Decrypts an encrypted bundle using the requesting user's private key.
 * The password is required to unlock the private key from the in-memory
 * keyStorage map (which was seeded from MongoDB during initEncryption).
 *
 * Called for:
 *   - Incoming live messages from other users
 *   - History messages (using the correct bundle — recipient copy or sender copy)
 */
export const decrypt = async (req, res) => {
  try {
    const { encryptedBundle, password } = req.body;
    const userId = req.user.id;

    if (!password) {
      return res.status(400).json({ error: 'Password is required for decryption' });
    }

    if (!encryptedBundle) {
      return res.status(400).json({ error: 'encryptedBundle is required' });
    }

    // retrievePrivateKey is synchronous
    const privateKey = keyManager.retrievePrivateKey(userId, password);

    if (!privateKey) {
      return res.status(400).json({
        error: 'Private key not found. Please re-login to restore your encryption key.'
      });
    }

    const decrypted = messageEncryption.decryptMessage(encryptedBundle, privateKey);

    if (decrypted === null) {
      return res.status(400).json({
        error: 'Decryption failed — bundle may be corrupt or encrypted for a different key'
      });
    }

    res.json({ success: true, decrypted });
  } catch (error) {
    console.error('Error decrypting message:', error);
    res.status(500).json({ error: error.message });
  }
};

// ── Fingerprint ───────────────────────────────────────────────────────────────

/**
 * GET /encryption/fingerprint
 *
 * Returns the current user's key fingerprint.
 * Clients share this out-of-band to verify each other's identity.
 */
export const getFingerprint = async (req, res) => {
  try {
    const fingerprint = await encryptionService.getUserFingerprint(req.user.id);

    if (!fingerprint) {
      return res.status(404).json({
        error: 'No encryption keys found. Please initialize encryption first.'
      });
    }

    res.json({ success: true, fingerprint });
  } catch (error) {
    console.error('Error getting fingerprint:', error);
    res.status(500).json({ error: error.message });
  }
};

// ── Verify ────────────────────────────────────────────────────────────────────

/**
 * POST /encryption/verify
 * Body: { contactId, fingerprint }
 *
 * Checks whether the provided fingerprint matches what is stored in MongoDB
 * for the given contact. Used for out-of-band identity verification.
 */
export const verify = async (req, res) => {
  try {
    const { contactId, fingerprint } = req.body;

    if (!contactId || !fingerprint) {
      return res.status(400).json({ error: 'contactId and fingerprint are required' });
    }

    const verified = await encryptionService.verifyKeyFingerprint(contactId, fingerprint);

    res.json({ success: true, verified });
  } catch (error) {
    console.error('Error verifying contact:', error);
    res.status(500).json({ error: error.message });
  }
};

// Default export for backward compatibility
const encryptionController = { initEncryption, encrypt, decrypt, getFingerprint, verify };
export default encryptionController;