import aiService from '../../services/ai.service.js';
import voiceService from '../../services/voice.service.js';
import webSearchService from '../../services/websearch.service.js';
import aiRepository from './ai.repository.js';
import aiMessageHandler from './ai.message.handler.js';

export const searchWeb = async (req, res) => {
  try {
    const { query, numResults = 5 } = req.query;
    
    if (!query) {
      return res.status(400).json({ error: 'Search query required' });
    }
    
    const results = await webSearchService.search(query, parseInt(numResults));
    
    res.json({
      success: true,
      data: results
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const textToSpeech = async (req, res) => {
  try {
    const { text, voice = 'alloy' } = req.body;
    const userId = req.user.id;
    
    if (!text) {
      return res.status(400).json({ error: 'Text required' });
    }
    
    const result = await voiceService.textToSpeech(text, voice, userId);
    
    res.json({
      success: result.success,
      data: result
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const playAudio = async (req, res) => {
  try {
    const { filepath } = req.body;
    const userId = req.user.id;
    
    if (!filepath) {
      return res.status(400).json({ error: 'Filepath required' });
    }
    
    const result = await voiceService.playAudio(filepath, userId);
    
    res.json({
      success: result.success,
      data: result
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const stopAudio = async (req, res) => {
  try {
    const { playbackId } = req.params;
    const stopped = voiceService.stopPlayback(playbackId);
    
    res.json({
      success: stopped,
      message: stopped ? 'Playback stopped' : 'Playback not found'
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const getVoices = async (req, res) => {
  try {
    const voices = voiceService.getAvailableVoices();
    
    res.json({
      success: true,
      data: voices
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const executeCode = async (req, res) => {
  try {
    const { code, language = 'javascript' } = req.body;
    const userId = req.user.id;
    
    if (!code) {
      return res.status(400).json({ error: 'Code required' });
    }
    
    // Check if user has code execution enabled
    const settings = await aiService.getUserSettings(userId);
    if (!settings.allowCodeExecution) {
      return res.status(403).json({ error: 'Code execution not enabled for your account' });
    }
    
    let result;
    switch(language) {
      case 'javascript':
      case 'js':
        result = await aiService.executeJavaScript(code);
        break;
      case 'python':
      case 'py':
        result = await aiService.executePython(code);
        break;
      case 'bash':
      case 'sh':
        result = await aiService.executeBash(code);
        break;
      default:
        return res.status(400).json({ error: `Language ${language} not supported` });
    }
    
    res.json({
      success: true,
      data: result
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const summarize = async (req, res) => {
  try {
    const { chatId } = req.params;
    const userId = req.user.id;
    
    const conversation = await aiService.getConversation(chatId, userId);
    if (!conversation || conversation.messages.length === 0) {
      return res.status(404).json({ error: 'No conversation found' });
    }
    
    const summary = await aiService.summarizeConversation(conversation);
    
    res.json({
      success: true,
      data: { summary }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const translate = async (req, res) => {
  try {
    const { text, targetLang = 'en' } = req.body;
    
    if (!text) {
      return res.status(400).json({ error: 'Text required' });
    }
    
    const translated = await aiService.translateText(text, targetLang);
    
    res.json({
      success: true,
      data: {
        original: text,
        translated,
        targetLang
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const getSettings = async (req, res) => {
  try {
    const userId = req.user.id;
    const settings = await aiService.getUserSettings(userId);
    
    res.json({
      success: true,
      data: settings
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const updateSettings = async (req, res) => {
  try {
    const userId = req.user.id;
    const updates = req.body;
    
    // Validate sensitive settings
    if (updates.allowCodeExecution !== undefined && updates.allowCodeExecution === true) {
      // Require confirmation for code execution
      if (!req.body.confirmCodeExecution) {
        return res.status(400).json({ 
          error: 'Code execution requires explicit confirmation. Set confirmCodeExecution: true' 
        });
      }
    }
    
    const result = await aiRepository.updateUserSettings(userId, updates);
    
    res.json({
      success: true,
      message: 'Settings updated',
      data: await aiService.getUserSettings(userId)
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const getModels = async (req, res) => {
  try {
    const models = aiService.getAvailableModels();
    
    res.json({
      success: true,
      data: models
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const getStatus = async (req, res) => {
  try {
    const userId = req.user.id;
    const settings = await aiService.getUserSettings(userId);
    
    res.json({
      success: true,
      data: {
        available: aiService.isAvailable(),
        userEnabled: settings.enabled,
        models: aiService.getAvailableModels(),
        voices: voiceService.getAvailableVoices(),
        webSearch: webSearchService.enabled,
        features: {
          codeExecution: settings.allowCodeExecution,
          webSearch: settings.allowWebSearch,
          imageAnalysis: settings.allowImageAnalysis,
          voiceResponses: settings.allowVoiceResponses
        },
        usage: await aiRepository.getUsageStats(userId, 1)
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};


export const resetConversation = async (req, res) => {
  try {
    const { chatId } = req.body;
    const userId = req.user.id;
    if (!chatId) {
      return res.status(400).json({ error: 'chatId is required' });
    }
    const result = await aiMessageHandler.resetConversation(chatId, userId);
    res.json({ success: true, data: result });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const getHistory = async (req, res) => {
  try {
    const { chatId } = req.params;
    const { limit = 20 } = req.query;
    const userId = req.user.id;
    if (!chatId) {
      return res.status(400).json({ error: 'chatId is required' });
    }
    const history = await aiMessageHandler.getConversationHistory(chatId, userId, parseInt(limit));
    res.json({ success: true, data: history });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const cancelStream = async (req, res) => {
  try {
    const { streamId } = req.params;
    if (!streamId) {
      return res.status(400).json({ error: 'streamId is required' });
    }
    const cancelled = aiService.cancelStream(streamId);
    res.json({ success: cancelled, message: cancelled ? 'Stream cancelled' : 'Stream not found' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// Enhanced getStats that works both with and without a chatId parameter
export const getStats = async (req, res) => {
  try {
    const userId = req.user.id;
    const { chatId } = req.params;      // may be undefined
    const { days = 7 } = req.query;

    if (chatId) {
      // Return stats for a specific conversation
      const conversation = await aiService.getConversation(chatId, userId);
      if (!conversation) {
        return res.status(404).json({ error: 'Conversation not found' });
      }
      const stats = {
        messageCount: conversation.messageCount,
        createdAt: conversation.createdAt,
        lastActivity: conversation.lastActivity,
        tokenUsage: conversation.tokenUsage,
        ageMinutes: Math.floor((Date.now() - conversation.createdAt) / 60000)
      };
      return res.json({ success: true, data: stats });
    } else {
      // Return global usage stats for the user
      const stats = await aiRepository.getUsageStats(userId, parseInt(days));
      return res.json({ success: true, data: stats });
    }
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// Make sure to export everything in the default object
export default {
  searchWeb,
  textToSpeech,
  playAudio,
  stopAudio,
  getVoices,
  executeCode,
  summarize,
  translate,
  getSettings,
  updateSettings,
  getStats,            // now handles both versions
  getModels,
  getStatus,
  resetConversation,   // added
  getHistory,          // added
  cancelStream         // added
};