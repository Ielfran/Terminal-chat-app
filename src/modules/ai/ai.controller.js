import aiService from '../../services/ai.service.js';
import aiMessageHandler from './ai.message.handler.js';

export const resetConversation = async (req, res) => {
  try {
    const { chatId } = req.body;
    const userId = req.user.id;
    
    const result = await aiMessageHandler.resetConversation(chatId, userId);
    
    res.json({
      success: true,
      data: result
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const getStats = async (req, res) => {
  try {
    const { chatId } = req.params;
    const stats = await aiMessageHandler.getConversationStats(chatId);
    
    res.json({
      success: true,
      data: stats
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const getStatus = async (req, res) => {
  try {
    res.json({
      success: true,
      data: {
        enabled: aiService.isAvailable(),
        model: process.env.OPENAI_MODEL,
        maxTokens: parseInt(process.env.AI_MAX_TOKENS)
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export default {
  resetConversation,
  getStats,
  getStatus
};