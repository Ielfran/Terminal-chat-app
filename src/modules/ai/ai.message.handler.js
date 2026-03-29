import aiService from '../../services/ai.service.js';
import aiRepository from './ai.repository.js';
import botSessionService from '../../services/bot-session.service.js';
import messageRepository from '../message/message.repository.js';
import encryptionService from '../../services/encryption.service.js';
import crypto from 'crypto';

class AIMessageHandler {
  
  /**
   * Handle message directed to AI bot
   */
  async handleMessage(socket, messageData) {
    try {
      const { chatId, chatType, content, isEncrypted, selfContent } = messageData;
      
      // Only handle messages that are for the bot
      if (!this.isMessageForBot(chatId, chatType, content)) {
        return false;
      }
      
      // Check if AI service is available
      if (!aiService.isAvailable()) {
        socket.emit('error', { 
          message: 'AI service is not available. Please check server configuration.'
        });
        return true;
      }
      
      // Get user settings
      const settings = await this.getSettings(socket.userId);
      
      if (!settings.enabled) {
        socket.emit('error', { 
          message: 'AI features are disabled for your account. Use /ai-config to enable.'
        });
        return true;
      }
      
      // Get the actual message content (decrypt if needed)
      let userMessage = content;
      
      if (isEncrypted && chatType === 'personal') {
        userMessage = await this.decryptForBot(content, socket.userId);
      }
      
      // Remove @mention if in group chat
      if (chatType === 'group') {
        const botUsername = botSessionService.getBotUser()?.username;
        userMessage = userMessage.replace(new RegExp(`@${botUsername}\\s*`, 'i'), '').trim();
      }
      
      console.log(`🤖 Processing AI message from ${socket.username} in ${chatType}: ${userMessage.substring(0, 50)}...`);
      
      // Send typing indicator
      socket.emit('ai:typing', { chatId, isTyping: true });
      
      // Generate stream ID for potential streaming
      const streamId = crypto.randomBytes(8).toString('hex');
      
      // Check if streaming is enabled in settings
      const useStreaming = settings.streamingEnabled !== false;
      
      let aiResponse;
      
      if (useStreaming && chatType === 'personal') {
        // Use streaming for personal chats
        await this.handleStreamingResponse(socket, chatId, userMessage, streamId, settings);
        socket.emit('ai:typing', { chatId, isTyping: false });
        return true;
      } else {
        // Use non-streaming response
        aiResponse = await aiService.generateResponse(
          chatId,
          socket.userId,
          userMessage,
          socket.username,
          socket
        );
      }
      
      // Send AI response back to the chat
      await this.sendAIResponse(socket, chatId, chatType, aiResponse, settings);
      
      socket.emit('ai:typing', { chatId, isTyping: false });
      
      return true;
      
    } catch (error) {
      console.error('Error handling AI message:', error);
      socket.emit('error', { message: 'Failed to process AI message: ' + error.message });
      socket.emit('ai:typing', { chatId: messageData.chatId, isTyping: false });
      return false;
    }
  }
  
  /**
   * Handle streaming response
   */
  async handleStreamingResponse(socket, chatId, userMessage, streamId, settings) {
    try {
      // Store stream in active streams map
      if (!this.activeStreams) {
        this.activeStreams = new Map();
      }
      
      this.activeStreams.set(streamId, { socket, chatId, userId: socket.userId });
      
      // Generate streaming response
      await aiService.generateStreamingResponse(
        chatId,
        socket.userId,
        userMessage,
        socket.username,
        socket,
        streamId
      );
      
    } catch (error) {
      console.error('Streaming error:', error);
      socket.emit('ai:stream-error', { streamId, error: error.message });
    } finally {
      this.activeStreams.delete(streamId);
    }
  }
  
  /**
   * Cancel active stream
   */
  cancelStream(streamId) {
    if (this.activeStreams && this.activeStreams.has(streamId)) {
      aiService.cancelStream(streamId);
      this.activeStreams.delete(streamId);
      return true;
    }
    return false;
  }
  
  /**
   * Check if message is intended for AI bot
   */
  isMessageForBot(chatId, chatType, content) {
    const botUser = botSessionService.getBotUser();
    if (!botUser) return false;
    
    // Personal chat with bot
    if (chatType === 'personal') {
      const userIds = chatId.split('_');
      if (userIds.includes(botUser._id.toString())) {
        return true;
      }
    }
    
    // Group chat with @mention
    if (chatType === 'group' && content) {
      const botUsername = botUser.username;
      const mentionPattern = new RegExp(`@${botUsername}\\b`, 'i');
      if (mentionPattern.test(content)) {
        return true;
      }
    }
    
    return false;
  }
  
  /**
   * Decrypt message for bot using bot's private key
   */
  async decryptForBot(encryptedContent, userId) {
    try {
      const botUser = botSessionService.getBotUser();
      if (!botUser) {
        throw new Error('Bot user not found');
      }
      
      // Get bot's private key from key manager
      const keyManager = (await import('../../crypto/keyManager.js')).default;
      const botPassword = process.env.AI_BOT_PASSWORD;
      
      if (!botPassword) {
        console.log('⚠️ Bot password not set, cannot decrypt');
        return "[Encrypted message - bot cannot decrypt]";
      }
      
      const privateKey = keyManager.retrievePrivateKey(botUser._id.toString(), botPassword);
      
      if (!privateKey) {
        console.log('⚠️ Bot private key not found');
        return "[Encrypted message - bot key missing]";
      }
      
      // Parse the encrypted bundle
      let bundle;
      try {
        bundle = typeof encryptedContent === 'string' ? JSON.parse(encryptedContent) : encryptedContent;
      } catch (e) {
        console.log('⚠️ Failed to parse encrypted bundle');
        return "[Encrypted message - invalid format]";
      }
      
      // Decrypt using bot's private key
      const messageEncryption = (await import('../../crypto/messageEncryption.js')).default;
      const decrypted = messageEncryption.decryptMessage(bundle, privateKey);
      
      return decrypted || "[Failed to decrypt message]";
      
    } catch (error) {
      console.error('Error decrypting for bot:', error);
      return "[Encrypted message - decryption failed]";
    }
  }
  
  /**
   * Send AI response to the chat with proper encryption
   */
  async sendAIResponse(socket, chatId, chatType, response, settings) {
    const botUser = botSessionService.getBotUser();
    
    if (!botUser) {
      console.error('❌ Bot user not initialized');
      return;
    }
    
    try {
      let contentToSend = response;
      let isEncrypted = false;
      let selfContent = null;
      
      // For personal chats, encrypt the response for the user
      if (chatType === 'personal') {
        // Extract the other user from chatId
        const userIds = chatId.split('_');
        const recipientId = userIds.find(id => id !== botUser._id.toString());
        
        if (recipientId) {
          // Get recipient's public key
          const recipientPublicKey = await encryptionService.getUserPublicKey(recipientId);
          
          if (recipientPublicKey) {
            // Encrypt for recipient
            const { encryptMessage } = await import('../../crypto/messageEncryption.js');
            const encryptedBundle = encryptMessage(response, recipientPublicKey);
            contentToSend = JSON.stringify(encryptedBundle);
            isEncrypted = true;
            
            // Also create encrypted version for bot (for history)
            const botPublicKey = await encryptionService.getUserPublicKey(botUser._id);
            if (botPublicKey) {
              const selfBundle = encryptMessage(response, botPublicKey);
              selfContent = JSON.stringify(selfBundle);
            }
          }
        }
      }
      
      // Add token usage info if enabled
      let finalResponse = response;
      if (settings?.showTokens && response !== "[Failed to decrypt message]") {
        // Token info will be added by the AI service
        finalResponse = response;
      }
      
      // Save message to database
      const savedMessage = await messageRepository.createMessage({
        content: isEncrypted ? null : finalResponse,
        encryptedContent: isEncrypted ? contentToSend : null,
        encryptedContentForSender: selfContent,
        senderId: botUser._id,
        senderName: botUser.username,
        chatId,
        chatType,
        isEncrypted,
        aiGenerated: true,
        aiModel: settings?.defaultModel || 'gpt-3.5-turbo',
        createdAt: new Date()
      });
      
      // Emit to room
      const roomName = `${chatType}:${chatId}`;
      socket.to(roomName).emit('new-message', {
        from: botUser._id,
        fromUsername: botUser.username,
        content: isEncrypted ? contentToSend : finalResponse,
        isEncrypted,
        chatType,
        chatId,
        aiGenerated: true,
        createdAt: savedMessage.createdAt
      });
      
      // Also send to sender's socket if they're not in the room
      socket.emit('new-message', {
        from: botUser._id,
        fromUsername: botUser.username,
        content: isEncrypted ? contentToSend : finalResponse,
        isEncrypted,
        chatType,
        chatId,
        aiGenerated: true,
        createdAt: savedMessage.createdAt
      });
      
      console.log(`🤖 AI response sent to ${chatType} chat ${chatId}`);
      
    } catch (error) {
      console.error('Error sending AI response:', error);
      socket.emit('error', { message: 'Failed to send AI response' });
    }
  }
  
  /**
   * Reset AI conversation for a chat
   */
  async resetConversation(chatId, userId) {
    try {
      const success = await aiService.resetConversation(chatId, userId);
      return {
        success,
        message: success ? '✅ AI conversation reset successfully' : 'No active conversation found to reset'
      };
    } catch (error) {
      console.error('Error resetting conversation:', error);
      return {
        success: false,
        message: 'Failed to reset conversation: ' + error.message
      };
    }
  }
  
  /**
   * Get AI conversation history
   */
  async getConversationHistory(chatId, userId, limit = 20) {
    try {
      return await aiService.getConversationHistory(chatId, userId, limit);
    } catch (error) {
      console.error('Error getting conversation history:', error);
      return [];
    }
  }
  
  /**
   * Get AI conversation stats
   */
  async getConversationStats(chatId, userId) {
    try {
      const conversation = await aiService.getConversation(chatId, userId);
      if (!conversation) return null;
      
      return {
        messageCount: conversation.messageCount,
        createdAt: conversation.createdAt,
        lastActivity: conversation.lastActivity,
        age: Math.floor((Date.now() - conversation.createdAt) / 1000 / 60),
        tokenUsage: conversation.tokenUsage
      };
    } catch (error) {
      console.error('Error getting conversation stats:', error);
      return null;
    }
  }
  
  /**
   * Update user AI settings
   */
  async updateSettings(userId, updates) {
    try {
      // Validate updates
      if (updates.temperature !== undefined) {
        if (updates.temperature < 0 || updates.temperature > 2) {
          throw new Error('Temperature must be between 0 and 2');
        }
      }
      
      if (updates.maxTokens !== undefined) {
        if (updates.maxTokens < 50 || updates.maxTokens > 4000) {
          throw new Error('Max tokens must be between 50 and 4000');
        }
      }
      
      if (updates.defaultModel !== undefined) {
        const availableModels = aiService.getAvailableModels();
        const modelExists = availableModels.some(m => m.id === updates.defaultModel);
        if (!modelExists) {
          throw new Error(`Model ${updates.defaultModel} not available`);
        }
      }
      
      const result = await aiRepository.updateUserSettings(userId, updates);
      return result;
    } catch (error) {
      console.error('Error updating settings:', error);
      throw error;
    }
  }
  
  /**
   * Get user AI settings
   */
  async getSettings(userId) {
    try {
      return await aiRepository.getUserSettings(userId);
    } catch (error) {
      console.error('Error getting settings:', error);
      return null;
    }
  }
  
  /**
   * Get usage statistics for user
   */
  async getUsageStats(userId, days = 7) {
    try {
      return await aiRepository.getUsageStats(userId, days);
    } catch (error) {
      console.error('Error getting usage stats:', error);
      return null;
    }
  }
  
  /**
   * Get available AI models
   */
  getAvailableModels() {
    return aiService.getAvailableModels();
  }
  
  /**
   * Check if AI service is available
   */
  isAIAvailable() {
    return aiService.isAvailable();
  }
}

export default new AIMessageHandler();