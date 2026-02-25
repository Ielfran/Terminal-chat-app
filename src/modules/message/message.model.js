class Message
{
  static validate(messageData)
  {
    if (!messageData.content || typeof messageData.content !== 'string')
    {
      throw new Error('Message content is required');
    }
    if (!messageData.senderId) {
      throw new Error('Sender ID is required');
    }
    if (!messageData.chatId) {
      throw new Error('chat ID is required');
    }
    if (!messageData.chatType) {
      throw new Error('Chat type is required');
    }
    
    return true;
  }
}

export default Message; 