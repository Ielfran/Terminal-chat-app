// src/modules/files/file.repository.js
import db from '../../config/db.js';
import File from './file.model.js';
import { ObjectId } from 'mongodb';
import fileUtils from '../../utils/file.utils.js';

class FileRepository {
  constructor() {
    this.getCollection = () => {
      if (!db.db) {
        throw new Error('Database not connected');
      }
      return db.db.collection('files');
    };
  }

  async create(fileData) {
    try {
      console.log('📁 Creating file record:', fileData.fileName);
      
      File.validate(fileData);
      
      const file = {
        ...fileData,
        createdAt: new Date(),
        updatedAt: new Date(),
        isDeleted: false
      };
      
      const result = await this.getCollection().insertOne(file);
      console.log('✅ File record created:', result.insertedId);
      
      return {
        _id: result.insertedId,
        ...file
      };
    } catch (error) {
      console.error('Error creating file record:', error);
      throw error;
    }
  }

  async findByFileId(fileId) {
    try {
      return await this.getCollection().findOne({ fileId, isDeleted: false });
    } catch (error) {
      console.error('Error finding file:', error);
      return null;
    }
  }

  async findByShareCode(shareCode) {
    try {
      return await this.getCollection().findOne({ shareCode, isDeleted: false });
    } catch (error) {
      console.error('Error finding file by share code:', error);
      return null;
    }
  }

  async findFilesByChat(chatId, chatType, limit = 50) {
    try {
      return await this.getCollection()
        .find({
          chatId,
          chatType,
          isDeleted: false,
          expiresAt: { $gt: new Date() }
        })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();
    } catch (error) {
      console.error('Error finding files by chat:', error);
      return [];
    }
  }

  async findFilesByUser(userId, limit = 50) {
    try {
      return await this.getCollection()
        .find({
          userId: new ObjectId(userId),
          isDeleted: false
        })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();
    } catch (error) {
      console.error('Error finding files by user:', error);
      return [];
    }
  }

  async incrementDownloadCount(fileId) {
    try {
      const result = await this.getCollection().updateOne(
        { fileId },
        { $inc: { downloadCount: 1 }, $set: { lastDownloadedAt: new Date() } }
      );
      return result.modifiedCount > 0;
    } catch (error) {
      console.error('Error incrementing download count:', error);
      return false;
    }
  }

  async deleteFile(fileId, userId) {
    try {
      const result = await this.getCollection().updateOne(
        { fileId, userId: new ObjectId(userId) },
        { $set: { isDeleted: true, deletedAt: new Date() } }
      );
      return result.modifiedCount > 0;
    } catch (error) {
      console.error('Error deleting file:', error);
      return false;
    }
  }

  async deleteExpiredFiles() {
    try {
      const result = await this.getCollection().updateMany(
        { expiresAt: { $lt: new Date() }, isDeleted: false },
        { $set: { isDeleted: true, deletedAt: new Date() } }
      );
      return result.modifiedCount;
    } catch (error) {
      console.error('Error deleting expired files:', error);
      return 0;
    }
  }
}

export default new FileRepository();