class AISettings {
  static validate(data) {
    if (!data.userId) throw new Error('User ID required');
    return true;
  }

  static getDefaults() {
    return {
      enabled: true,
      defaultModel: 'gpt-3.5-turbo',
      temperature: 0.7,
      maxTokens: 500,
      systemPrompt: null,
      
      // Phase 2 features
      autoRespond: false,
      showTokens: true,
      persistHistory: true,
      maxHistoryDays: 30,
      streamingEnabled: true,
      
      // Phase 3 features
      allowCodeExecution: false, // Must opt-in for security
      allowWebSearch: true,
      allowImageAnalysis: true,
      allowVoiceResponses: true,
      
      preferredVoice: 'alloy',
      responseStyle: 'concise', // concise, detailed, technical
      
      // Advanced features
      contextMemory: 20, // Number of messages to remember
      autoSummarize: false, // Auto-summarize long conversations
      translationTarget: 'en',
      
      // Rate limiting
      dailyLimit: 100, // Messages per day
      monthlyLimit: 2000,
      
      // Privacy
      shareDataForTraining: false,
      storePersonalInfo: false
    };
  }
}

export default AISettings;