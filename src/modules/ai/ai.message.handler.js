import aiService from '../../services/ai.service.js';
import botSessionService from '../../services/bot-session.service.js';
import messageRepository from '../message/message.repository.js';
import encryptionService from '../../services/encryption.service.js';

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
      
      // Get the actual message content (decrypt if needed)
      let userMessage = content;
      
      if (isEncrypted && chatType === 'personal') {
        // For encrypted messages, we need to decrypt with bot's key
        // This is a simplified version - you'd need bot's private key
        userMessage = await this.decryptForBot(content);
      }
      
      console.log(`🤖 Processing AI message from ${socket.username} in ${chatType}: ${userMessage.substring(0, 50)}...`);
      
      // Generate AI response
      const aiResponse = await aiService.generateResponse(
        chatId,
        socket.userId,
        userMessage,
        socket.username
      );
      
      // Send AI response back to the chat
      await this.sendAIResponse(socket, chatId, chatType, aiResponse);
      
      return true;
      
    } catch (error) {
      console.error('Error handling AI message:', error);
      socket.emit('error', { message: 'Failed to process AI message' });
      return false;
    }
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
      if (content.includes(`@${botUsername}`) || content.toLowerCase().includes(`@${botUsername.toLowerCase()}`)) {
        return true;
      }
    }
    
    return false;
  }
  
  /**
   * Decrypt message for bot (simplified)
   */
  async decryptForBot(encryptedContent) {
    // In a real implementation, you'd decrypt using bot's private key
    // For Phase 1, we'll assume messages to bot are not encrypted
    // or we have a special system key
    
    console.log('⚠️ Bot decryption not fully implemented in Phase 1');
    return "Message received (encrypted)";
  }
  
  /**
   * Send AI response to the chat
   */
  async sendAIResponse(socket, chatId, chatType, response) {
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
      
      // Save message to database
      const savedMessage = await messageRepository.createMessage({
        content: isEncrypted ? null : response,
        encryptedContent: isEncrypted ? contentToSend : null,
        encryptedContentForSender: selfContent,
        senderId: botUser._id,
        senderName: botUser.username,
        chatId,
        chatType,
        isEncrypted,
        createdAt: new Date()
      });
      
      // Emit to room
      const roomName = `${chatType}:${chatId}`;
      socket.to(roomName).emit('new-message', {
        from: botUser._id,
        fromUsername: botUser.username,
        content: isEncrypted ? contentToSend : response,
        isEncrypted,
        chatType,
        chatId,
        createdAt: savedMessage.createdAt
      });
      
      // Also send to sender's socket if they're not in the room
      socket.emit('new-message', {
        from: botUser._id,
        fromUsername: botUser.username,
        content: isEncrypted ? contentToSend : response,
        isEncrypted,
        chatType,
        chatId,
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
    const success = aiService.resetConversation(chatId);
    return {
      success,
      message: success ? 'AI conversation reset' : 'No active conversation found'
    };
  }
  
  /**
   * Get AI conversation stats
   */
  async getConversationStats(chatId) {
    return aiService.getConversationStats(chatId);
  }
}

export default new AIMessageHandler();