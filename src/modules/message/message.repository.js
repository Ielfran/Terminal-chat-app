import db from '../../config/db.js';
import Message from './message.model.js';
import { ObjectId } from 'mongodb';

class MessageRepository
{
  constructor()
  {
    this.getCollection = () => db.getDb().collection('messages');
  }

  async createMessage(messageData)
  {
    Message.validate(messageData);

    const message = {
      ...messageData,
      createdAt: new Date(),
      readBy: [messageData.senderId]
    };

    try {
      const result = await this.getCollection().insertOne(message);
      
      return { 
        ...message,
        _id: result.insertedId 
      };
    } catch (err) {
      console.error('Failed to save message:', err);
      throw new Error('Failed to save message');
    }
  }
  
  async getChatMessages(chatId, chatType, limit = 50)
  {
    try {
      const messages = await this.getCollection()
        .find({
          chatId,
          chatType
        })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();
      return messages;
    } catch (err) {
      console.error('Failed to get messages:', err);
      throw new Error('Failed to get messages');
    } 
  }

  async getRoomMessages(roomId, limit = 50)
  {
    try {
      const messages = await this.getCollection()
        .find({ 
          roomId,
          chatType: 'room'
         })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();
      return messages;
    } catch (err) {
      console.error('Failed to get messages:', err);
      throw new Error('Failed to get messages');
    }
  }

  async markAsRead(messageId, userId)
  {
    try {
      await this.getCollection().updateOne(
        { _id: new ObjectId(messageId) },
        { $addToSet: { readBy: userId } }
      );
    } catch (err) {
      console.error('Failed to mark messages as read:', err);
    }
  }

  async getPrivateMessages(userId1, userId2, limit = 50)
  {
    try {
      return await this.getCollection()
        .find({
          $or: [
            {senderId: userId1, receiverId: userId2},
            {senderId: userId2, receiverId: userId1}
          ],
          type: 'private'
        })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();
    } catch (error) {
      console.error('Failed to get private messages:', err);
      throw new Error('Failed to get private messages');
    }
  }
}

export default new MessageRepository();