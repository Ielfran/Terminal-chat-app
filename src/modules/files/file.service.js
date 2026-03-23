// src/modules/files/file.service.js
import fileRepository from './file.repository.js';
import storageService from '../../services/storage.service.js';
import fileUtils from '../../utils/file.utils.js';
import { fileConfig } from '../../config/file.config.js';

class FileService {
  async uploadFile(fileData, user, chat) {
    try {
      const { buffer, originalname, mimetype, size } = fileData;
      
      // Validate file
      if (!fileUtils.isValidFileType(mimetype)) {
        throw new Error('File type not allowed');
      }
      
      if (!fileUtils.isValidFileSize(size)) {
        throw new Error(`File too large. Max size: ${fileUtils.formatFileSize(fileConfig.maxFileSize)}`);
      }
      
      // Generate IDs
      const fileId = fileUtils.generateFileId();
      const shareCode = fileUtils.generateShareCode();
      
      // Save to storage
      const storagePath = await storageService.saveFile(buffer, fileId, originalname);
      
      // Calculate expiry date
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + fileConfig.fileExpirationDays);
      
      // Create database record
      const fileRecord = await fileRepository.create({
        fileId,
        shareCode,
        fileName: fileUtils.sanitizeFilename(originalname),
        originalName: originalname,
        fileSize: size,
        formattedSize: fileUtils.formatFileSize(size),
        mimeType: mimetype,
        fileType: fileUtils.getFileCategory(mimetype),
        icon: fileUtils.getFileIcon(mimetype),
        storagePath,
        userId: user.id,
        uploadedBy: user.username,
        uploadedAt: new Date(),
        expiresAt,
        chatId: chat.id,
        chatType: chat.type,
        downloadCount: 0,
        metadata: {
          hasPreview: mimetype.startsWith('text/') || mimetype === 'application/pdf',
          fileExtension: fileUtils.getExtension(mimetype)
        }
      });
      
      return {
        fileId,
        shareCode,
        fileName: fileRecord.fileName,
        fileSize: fileRecord.formattedSize,
        mimeType,
        expiresAt
      };
    } catch (error) {
      console.error('Error uploading file:', error);
      throw error;
    }
  }
  
  async getFileByShareCode(shareCode) {
    const file = await fileRepository.findByShareCode(shareCode);
    
    if (!file) {
      throw new Error('File not found or expired');
    }
    
    if (file.expiresAt < new Date()) {
      throw new Error('File has expired');
    }
    
    return file;
  }
  
  async downloadFile(shareCode, userId) {
    const file = await this.getFileByShareCode(shareCode);
    
    // Check permissions (only chat participants)
    // This should be checked by the controller
    
    // Get file buffer
    const fileBuffer = await storageService.getFile(file.storagePath);
    
    // Increment download count
    await fileRepository.incrementDownloadCount(file.fileId);
    
    return {
      file,
      buffer: fileBuffer
    };
  }
  
  async getFilePreview(fileId, userId) {
    const file = await fileRepository.findByFileId(fileId);
    
    if (!file) {
      throw new Error('File not found');
    }
    
    const fileBuffer = await storageService.getFile(file.storagePath);
    
    let preview = null;
    
    if (file.mimeType.startsWith('text/')) {
      const text = await fileUtils.getTextPreview(fileBuffer);
      preview = {
        type: 'text',
        content: text,
        lines: text.split('\n').length
      };
    } else if (file.mimeType.startsWith('image/')) {
      const asciiPreview = await fileUtils.getImagePreview(fileBuffer);
      preview = {
        type: 'image',
        ...asciiPreview
      };
    }
    
    return {
      file,
      preview
    };
  }
  
  async getChatFiles(chatId, chatType, limit = 20) {
    return await fileRepository.findFilesByChat(chatId, chatType, limit);
  }
  
  async getUserFiles(userId, limit = 20) {
    return await fileRepository.findFilesByUser(userId, limit);
  }
  
  async deleteFile(fileId, userId) {
    const file = await fileRepository.findByFileId(fileId);
    
    if (!file) {
      throw new Error('File not found');
    }
    
    if (file.userId.toString() !== userId.toString()) {
      throw new Error('Not authorized to delete this file');
    }
    
    const deleted = await fileRepository.deleteFile(fileId, userId);
    
    if (deleted) {
      // Don't delete from storage immediately, keep for expired files
      // Or schedule for cleanup
    }
    
    return deleted;
  }
}

export default new FileService();