class Message
{
  static validate(messageData)
  {
    if (!messageData.text || typeof messageData.text !== 'string')
    {
      throw new Error('Message content is required');
    }
    if (!messageData.senderId) {
      throw new Error('Sender ID is required');
    }
    return true;
  }
}

export default new Message();