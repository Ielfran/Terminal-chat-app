import db from '../../config/db.js';
import { ObjectId } from 'mongodb';
import AIConversation from './ai.model.js';
import AISettings from './ai.settings.model.js';

class AIRepository {
  constructor() {
    this.getConversationsCollection = () => {
      if (!db.db) throw new Error('Database not connected');
      return db.db.collection('ai_conversations');
    };
    
    this.getSettingsCollection = () => {
      if (!db.db) throw new Error('Database not connected');
      return db.db.collection('ai_settings');
    };
  }

  // ── Conversation Management ──────────────────────────────────────────────
  
  async saveConversation(conversationData) {
    try {
      AIConversation.validate(conversationData);
      
      const conversation = {
        ...conversationData,
        updatedAt: new Date(),
        createdAt: conversationData.createdAt || new Date()
      };
      
      const result = await this.getConversationsCollection().updateOne(
        { conversationId: conversationData.conversationId },
        { $set: conversation },
        { upsert: true }
      );
      
      console.log(`✅ Saved conversation: ${conversationData.conversationId}`);
      return result;
    } catch (error) {
      console.error('Error saving conversation:', error);
      throw error;
    }
  }
  
  async getConversation(conversationId) {
    try {
      return await this.getConversationsCollection().findOne({ conversationId });
    } catch (error) {
      console.error('Error getting conversation:', error);
      return null;
    }
  }
  
  async getConversationByChat(chatId, userId) {
    try {
      return await this.getConversationsCollection().findOne({
        chatId,
        userId: new ObjectId(userId),
        isActive: true
      });
    } catch (error) {
      console.error('Error getting conversation by chat:', error);
      return null;
    }
  }
  
  async addMessageToConversation(conversationId, message) {
    try {
      const result = await this.getConversationsCollection().updateOne(
        { conversationId },
        {
          $push: { messages: message },
          $set: {
            lastActivity: new Date(),
            updatedAt: new Date(),
            messageCount: { $inc: 1 }
          }
        }
      );
      return result.modifiedCount > 0;
    } catch (error) {
      console.error('Error adding message to conversation:', error);
      return false;
    }
  }
  
  async deleteConversation(conversationId) {
    try {
      const result = await this.getConversationsCollection().deleteOne({ conversationId });
      console.log(`🗑️ Deleted conversation: ${conversationId}`);
      return result.deletedCount > 0;
    } catch (error) {
      console.error('Error deleting conversation:', error);
      return false;
    }
  }
  
  async getUserConversations(userId, limit = 20, offset = 0) {
    try {
      const conversations = await this.getConversationsCollection()
        .find({ userId: new ObjectId(userId) })
        .sort({ lastActivity: -1 })
        .skip(offset)
        .limit(limit)
        .toArray();
      
      return conversations;
    } catch (error) {
      console.error('Error getting user conversations:', error);
      return [];
    }
  }
  
  // ── Settings Management ──────────────────────────────────────────────────
  
  async getUserSettings(userId) {
    try {
      let settings = await this.getSettingsCollection().findOne({
        userId: new ObjectId(userId)
      });
      
      if (!settings) {
        settings = {
          userId: new ObjectId(userId),
          ...AISettings.getDefaults(),
          createdAt: new Date(),
          updatedAt: new Date()
        };
        await this.getSettingsCollection().insertOne(settings);
      }
      
      return settings;
    } catch (error) {
      console.error('Error getting user settings:', error);
      return AISettings.getDefaults();
    }
  }
  
  async updateUserSettings(userId, updates) {
    try {
      const result = await this.getSettingsCollection().updateOne(
        { userId: new ObjectId(userId) },
        {
          $set: {
            ...updates,
            updatedAt: new Date()
          }
        },
        { upsert: true }
      );
      
      return result.modifiedCount > 0;
    } catch (error) {
      console.error('Error updating user settings:', error);
      return false;
    }
  }
  
  // ── Cleanup ──────────────────────────────────────────────────────────────
  
  async cleanupOldConversations(daysOld = 30) {
    try {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - daysOld);
      
      const result = await this.getConversationsCollection().deleteMany({
        lastActivity: { $lt: cutoffDate },
        isActive: false
      });
      
      console.log(`🧹 Cleaned up ${result.deletedCount} old conversations`);
      return result.deletedCount;
    } catch (error) {
      console.error('Error cleaning up conversations:', error);
      return 0;
    }
  }
  
  async getUsageStats(userId, days = 7) {
    try {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - days);
      
      const conversations = await this.getConversationsCollection()
        .find({
          userId: new ObjectId(userId),
          lastActivity: { $gt: cutoffDate }
        })
        .toArray();
      
      let totalMessages = 0;
      let totalTokens = 0;
      
      conversations.forEach(conv => {
        totalMessages += conv.messageCount || 0;
        if (conv.tokenUsage) {
          totalTokens += conv.tokenUsage.total || 0;
        }
      });
      
      return {
        totalMessages,
        totalTokens,
        conversations: conversations.length,
        estimatedCost: (totalTokens / 1000) * 0.002 // ~$0.002 per 1K tokens
      };
    } catch (error) {
      console.error('Error getting usage stats:', error);
      return null;
    }
  }
}

export default new AIRepository();