// src/modules/message/message.repository.js
import db from '../../config/db.js';
import Message from './message.model.js';
import { ObjectId } from 'mongodb';

class MessageRepository
{
  constructor()
  {
    this.getCollection = () => {
      if (!db.db) {
        console.error('❌ Database not connected in MessageRepository');
        throw new Error('Database not connected');
      }
      return db.db.collection('messages');
    };
  }

  // ── Core message operations ───────────────────────────────────────────────

  async createMessage(messageData)
  {
    try {
      console.log('📝 Creating message in chat:', messageData.chatId);

      Message.validate(messageData);

      const message = {
        ...messageData,
        createdAt: new Date(),
        readBy: [messageData.senderId]
      };

      const result = await this.getCollection().insertOne(message);
      console.log('✅ Message created successfully');

      return { ...message, _id: result.insertedId };
    } catch (err) {
      console.error('❌ Failed to save message:', err);
      throw new Error('Failed to save message');
    }
  }

  async getChatMessages(chatId, chatType, limit = 50)
  {
    try {
      console.log(`📋 Getting ${chatType} messages for chat:`, chatId);

      const messages = await this.getCollection()
        .find({ chatId, chatType })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();

      console.log(`✅ Found ${messages.length} messages`);
      return messages;
    } catch (err) {
      console.error('❌ Failed to get messages:', err);
      throw new Error('Failed to get messages');
    }
  }

  async getRoomMessages(roomId, limit = 50)
  {
    try {
      console.log('📋 Getting room messages for room:', roomId);

      const messages = await this.getCollection()
        .find({ roomId, chatType: 'room' })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();

      console.log(`✅ Found ${messages.length} room messages`);
      return messages;
    } catch (err) {
      console.error('❌ Failed to get room messages:', err);
      throw new Error('Failed to get room messages');
    }
  }

  async markAsRead(messageId, userId)
  {
    try {
      await this.getCollection().updateOne(
        { _id: new ObjectId(messageId) },
        { $addToSet: { readBy: userId } }
      );
    } catch (err) {
      console.error('❌ Failed to mark message as read:', err);
      throw new Error('Failed to mark message as read');
    }
  }

  async getPrivateMessages(userId1, userId2, limit = 50)
  {
    try {
      const messages = await this.getCollection()
        .find({
          $or: [
            { senderId: userId1, receiverId: userId2 },
            { senderId: userId2, receiverId: userId1 }
          ],
          chatType: 'private'
        })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();

      return messages;
    } catch (err) {
      console.error('❌ Failed to get private messages:', err);
      throw new Error('Failed to get private messages');
    }
  }

  async deleteMessage(messageId)
  {
    try {
      const result = await this.getCollection().deleteOne({
        _id: new ObjectId(messageId)
      });
      return result.deletedCount > 0;
    } catch (err) {
      console.error('❌ Failed to delete message:', err);
      throw new Error('Failed to delete message');
    }
  }

  async getUnreadCount(userId)
  {
    try {
      return await this.getCollection().countDocuments({
        receiverId: userId,
        readBy: { $ne: userId }
      });
    } catch (err) {
      console.error('❌ Failed to get unread count:', err);
      throw new Error('Failed to get unread count');
    }
  }

  // ── Encrypted message operations ──────────────────────────────────────────

  /**
   * Store an encrypted message with two bundles:
   *   encryptedContent          — encrypted for the recipient
   *   encryptedContentForSender — encrypted for the sender (for history decryption)
   */
  async createEncryptedMessage(messageData) {
    try {
      console.log('📝 Creating encrypted message in chat:', messageData.chatId);

      const message = {
        ...messageData,
        isEncrypted:               true,
        encryptedContent:          messageData.encryptedContent,
        encryptedContentForSender: messageData.encryptedContentForSender || null,
        content:                   null,
        createdAt:                 new Date(),
        readBy:                    [messageData.senderId]
      };

      const result = await this.getCollection().insertOne(message);
      console.log('✅ Encrypted message created successfully');

      return { ...message, _id: result.insertedId };
    } catch (err) {
      console.error('❌ Failed to save encrypted message:', err);
      throw new Error('Failed to save encrypted message');
    }
  }

  async getEncryptedMessages(chatId, chatType, limit = 50) {
    try {
      return await this.getCollection()
        .find({ chatId, chatType, isEncrypted: true })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();
    } catch (err) {
      console.error('Failed to get encrypted messages:', err);
      return [];
    }
  }

  // ── Search ────────────────────────────────────────────────────────────────

  /**
   * Server-side full-text search.
   * Only searches plain-text messages (room / group).
   * Encrypted personal messages are handled client-side via getAllChatMessages.
   */
  async searchMessages(query, filters = {}) {
    try {
      const { chatId, chatType, sender, from, to, limit = 20 } = filters;

      const filter = {
        isEncrypted: { $ne: true },
        content:     { $ne: null }
      };

      if (chatId)   filter.chatId   = chatId;
      if (chatType) filter.chatType = chatType;
      if (sender)   filter.senderName = { $regex: sender, $options: 'i' };

      if (from || to) {
        filter.createdAt = {};
        if (from) filter.createdAt.$gte = new Date(from);
        if (to)   filter.createdAt.$lte = new Date(to);
      }

      let results;

      if (query && query.trim()) {
        filter.$text = { $search: query };
        results = await this.getCollection()
          .find(filter, { score: { $meta: 'textScore' } })
          .sort({ score: { $meta: 'textScore' }, createdAt: -1 })
          .limit(limit)
          .toArray();
      } else {
        results = await this.getCollection()
          .find(filter)
          .sort({ createdAt: -1 })
          .limit(limit)
          .toArray();
      }

      return results;
    } catch (err) {
      console.error('❌ Search failed:', err);
      return [];
    }
  }

  /**
   * Fetch ALL messages for a personal or group chat so the client can
   * decrypt them locally and run a search.
   *
   * Returns both plain-text and encrypted messages — the caller decides
   * what to do with each type.
   *
   * Optional date range can narrow the result set so we don't pull the
   * entire history when the user uses --from / --to flags.
   *
   * @param {string} chatId
   * @param {string} chatType
   * @param {number} limit       - Safety cap (default 500)
   * @param {object} dateFilter  - { from?: string, to?: string } ISO dates
   */
  async getAllChatMessages(chatId, chatType, limit = 500, dateFilter = {}) {
    try {
      console.log(`📋 Fetching all ${chatType} messages for client-side search: ${chatId}`);

      const filter = { chatId, chatType };

      if (dateFilter.from || dateFilter.to) {
        filter.createdAt = {};
        if (dateFilter.from) filter.createdAt.$gte = new Date(dateFilter.from);
        if (dateFilter.to)   filter.createdAt.$lte = new Date(dateFilter.to);
      }

      const messages = await this.getCollection()
        .find(filter)
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();

      console.log(`✅ Fetched ${messages.length} messages for client-side search`);
      return messages;
    } catch (err) {
      console.error('❌ Failed to get messages for client-side search:', err);
      return [];
    }
  }

  /**
   * Search suggestions — unique content snippets matching a partial query.
   * Only plain-text messages (encrypted content is excluded).
   */
  async getSearchSuggestions(partialQuery, chatId = null, limit = 5) {
    try {
      const filter = {
        isEncrypted: { $ne: true },
        content:     { $regex: partialQuery, $options: 'i' }
      };
      if (chatId) filter.chatId = chatId;

      const results = await this.getCollection()
        .find(filter)
        .sort({ createdAt: -1 })
        .limit(limit)
        .project({ content: 1, senderName: 1, createdAt: 1, chatId: 1, chatType: 1 })
        .toArray();

      const seen = new Set();
      return results
        .filter(r => r.content && !seen.has(r.content) && seen.add(r.content))
        .map(r => ({
          text:   r.content.length > 60 ? r.content.substring(0, 60) + '…' : r.content,
          sender: r.senderName,
          date:   new Date(r.createdAt).toLocaleDateString()
        }));
    } catch (err) {
      console.error('❌ Suggestions failed:', err);
      return [];
    }
  }
}

export default new MessageRepository();