import OpenAI from 'openai';
import crypto from 'crypto';

class AIService {
  constructor() {
    this.openai = null;
    this.conversations = new Map(); // chatId -> conversation context
    this.isEnabled = process.env.AI_ENABLED === 'true';
    
    if (this.isEnabled && process.env.OPENAI_API_KEY) {
      this.openai = new OpenAI({
        apiKey: process.env.OPENAI_API_KEY
      });
      console.log('🤖 AI Service initialized with OpenAI');
    } else {
      console.log('⚠️ AI Service disabled - missing API key or disabled');
    }
  }

  /**
   * Generate a response using OpenAI
   */
  async generateResponse(chatId, userId, userMessage, username = 'User') {
    if (!this.isEnabled || !this.openai) {
      return "AI service is not enabled. Please check server configuration.";
    }

    try {
      // Get or create conversation context
      let context = this.getConversationContext(chatId);
      
      // Add user message to context
      context.messages.push({
        role: 'user',
        content: userMessage,
        timestamp: new Date()
      });
      
      // Keep only last 20 messages to manage token usage
      if (context.messages.length > 20) {
        context.messages = context.messages.slice(-20);
      }
      
      // Prepare messages for OpenAI
      const openaiMessages = [
        {
          role: 'system',
          content: this.getSystemPrompt(username)
        },
        ...context.messages.map(msg => ({
          role: msg.role,
          content: msg.content
        }))
      ];
      
      console.log(`🤖 Sending request to OpenAI for chat ${chatId}`);
      console.log(`   Messages in context: ${openaiMessages.length}`);
      
      // Call OpenAI API
      const completion = await this.openai.chat.completions.create({
        model: process.env.OPENAI_MODEL || 'gpt-3.5-turbo',
        messages: openaiMessages,
        max_tokens: parseInt(process.env.AI_MAX_TOKENS) || 500,
        temperature: parseFloat(process.env.AI_TEMPERATURE) || 0.7,
        stream: false
      });
      
      const response = completion.choices[0].message.content;
      
      // Add AI response to context
      context.messages.push({
        role: 'assistant',
        content: response,
        timestamp: new Date()
      });
      
      // Update context timestamp
      context.lastActivity = new Date();
      context.messageCount++;
      
      console.log(`✅ AI response generated (${response.length} chars)`);
      console.log(`   Tokens used: ${completion.usage.total_tokens}`);
      
      return response;
      
    } catch (error) {
      console.error('❌ OpenAI API error:', error);
      
      if (error.status === 429) {
        return "I'm receiving too many requests right now. Please try again in a moment.";
      } else if (error.status === 401) {
        return "AI service authentication failed. Please contact administrator.";
      } else {
        return "I encountered an error processing your request. Please try again.";
      }
    }
  }

  /**
   * Get system prompt for the AI
   */
  getSystemPrompt(username) {
    return `You are a helpful AI assistant in a terminal chat application. 
You're talking to ${username}. 
Keep responses concise and friendly. 
You can help with programming, general knowledge, math, and everyday questions.
Use markdown for formatting when appropriate (code blocks, lists, etc.).
Be respectful and helpful.`;
  }

  /**
   * Get or create conversation context for a chat
   */
  getConversationContext(chatId) {
    if (!this.conversations.has(chatId)) {
      this.conversations.set(chatId, {
        messages: [],
        createdAt: new Date(),
        lastActivity: new Date(),
        messageCount: 0
      });
    }
    
    return this.conversations.get(chatId);
  }

  /**
   * Reset conversation context for a chat
   */
  resetConversation(chatId) {
    if (this.conversations.has(chatId)) {
      this.conversations.delete(chatId);
      console.log(`🔄 Reset conversation for chat ${chatId}`);
      return true;
    }
    return false;
  }

  /**
   * Get conversation stats for a chat
   */
  getConversationStats(chatId) {
    const context = this.conversations.get(chatId);
    if (!context) {
      return null;
    }
    
    return {
      messageCount: context.messageCount,
      createdAt: context.createdAt,
      lastActivity: context.lastActivity,
      age: Math.floor((Date.now() - context.createdAt) / 1000 / 60) // minutes
    };
  }

  /**
   * Clean up old conversations (inactive for > 30 minutes)
   */
  cleanupOldConversations() {
    const now = Date.now();
    const inactiveThreshold = 30 * 60 * 1000; // 30 minutes
    
    let cleaned = 0;
    for (const [chatId, context] of this.conversations.entries()) {
      if (now - context.lastActivity > inactiveThreshold) {
        this.conversations.delete(chatId);
        cleaned++;
      }
    }
    
    if (cleaned > 0) {
      console.log(`🧹 Cleaned up ${cleaned} inactive AI conversations`);
    }
  }

  /**
   * Check if AI service is available
   */
  isAvailable() {
    return this.isEnabled && this.openai !== null;
  }
}

// Start cleanup interval (every hour)
const aiService = new AIService();
setInterval(() => aiService.cleanupOldConversations(), 60 * 60 * 1000);

export default aiService;