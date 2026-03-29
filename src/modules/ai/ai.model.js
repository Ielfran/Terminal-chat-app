class AIConversation {
  static validate(data) {
    if (!data.conversationId) throw new Error('Conversation ID required');
    if (!data.userId) throw new Error('User ID required');
    if (!data.chatId) throw new Error('Chat ID required');
    return true;
  }

  static toResponse(conv) {
    return {
      conversationId: conv.conversationId,
      userId: conv.userId,
      chatId: conv.chatId,
      chatType: conv.chatType,
      messageCount: conv.messages?.length || 0,
      createdAt: conv.createdAt,
      lastActivity: conv.lastActivity,
      settings: conv.settings
    };
  }
}

export default AIConversation;