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
      
      return { 
        ...message,
        _id: result.insertedId 
      };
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
        .find({
          chatId,
          chatType
        })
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
        .find({ 
          roomId,
          chatType: 'room'
         })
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
      console.log('👁️ Marking message as read:', messageId);
      
      await this.getCollection().updateOne(
        { _id: new ObjectId(messageId) },
        { $addToSet: { readBy: userId } }
      );
      
      console.log('✅ Message marked as read');
    } catch (err) {
      console.error('❌ Failed to mark message as read:', err);
      throw new Error('Failed to mark message as read');
    }
  }

  async getPrivateMessages(userId1, userId2, limit = 50)
  {
    try {
      console.log('📋 Getting private messages between users');
      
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
      
      console.log(`✅ Found ${messages.length} private messages`);
      return messages;
    } catch (err) {
      console.error('❌ Failed to get private messages:', err);
      throw new Error('Failed to get private messages');
    }
  }

  async deleteMessage(messageId)
  {
    try {
      console.log('🗑️ Deleting message:', messageId);
      
      const result = await this.getCollection().deleteOne({ 
        _id: new ObjectId(messageId) 
      });
      
      console.log('✅ Message deleted successfully');
      return result.deletedCount > 0;
    } catch (err) {
      console.error('❌ Failed to delete message:', err);
      throw new Error('Failed to delete message');
    }
  }

  async getUnreadCount(userId)
  {
    try {
      console.log('📋 Getting unread count for user:', userId);
      
      const count = await this.getCollection().countDocuments({
        receiverId: userId,
        readBy: { $ne: userId }
      });
      
      console.log(`✅ User has ${count} unread messages`);
      return count;
    } catch (err) {
      console.error('❌ Failed to get unread count:', err);
      throw new Error('Failed to get unread count');
    }
  }

  // Add encrypted message storage methods

  async createEncryptedMessage(messageData) {
    try {
      console.log('📝 Creating encrypted message in chat:', messageData.chatId);

      const message = {
        ...messageData,
        isEncrypted: true,  // Flag to indicate this is encrypted
        encryptedContent: messageData.encryptedContent, // The encrypted bundle
        createdAt: new Date(),
        readBy: [messageData.senderId]
      };

      const result = await this.getCollection().insertOne(message);
      console.log('✅ Encrypted message created successfully');

      return { 
        ...message,
        _id: result.insertedId 
      };
    } catch (err) {
      console.error('❌ Failed to save encrypted message:', err);
      throw new Error('Failed to save encrypted message');
    }
  }

  async getEncryptedMessages(chatId, chatType, limit = 50) {
    try {
      const messages = await this.getCollection()
        .find({
          chatId,
          chatType,
          isEncrypted: true
        })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();
      
      return messages;
    } catch (err) {
      console.error('Failed to get encrypted messages:', err);
      return [];
    }
  }
}

export default new MessageRepository();