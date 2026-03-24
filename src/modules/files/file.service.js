// src/modules/files/file.service.js
import fileRepository from './file.repository.js';
import storageService from '../../services/storage.service.js';
import fileUtils from '../../utils/file.utils.js';
import { fileConfig } from '../../config/file.config.js';
import path from 'path';
import mime from 'mime-types';

class FileService {
   async uploadFile(fileData, user, chat) {
    try {
      let { buffer, originalname, mimetype, size } = fileData;
      
      console.log('📁 File upload attempt:');
      console.log(`   Original name: ${originalname}`);
      console.log(`   Detected MIME type: ${mimetype}`);
      console.log(`   File size: ${size} bytes`);
      
      // Manual mapping for common extensions when MIME is application/octet-stream
      const ext = path.extname(originalname).toLowerCase();
      const extensionMap = {
        '.txt': 'text/plain',
        '.log': 'text/plain',
        '.js': 'text/javascript',
        '.json': 'application/json',
        '.html': 'text/html',
        '.css': 'text/css',
        '.md': 'text/markdown',
        '.py': 'text/x-python',
        '.java': 'text/x-java',
        '.c': 'text/x-c',
        '.cpp': 'text/x-c++',
        '.h': 'text/x-c',
        '.hpp': 'text/x-c++',
        '.rb': 'text/x-ruby',
        '.php': 'text/x-php',
        '.go': 'text/x-go',
        '.rs': 'text/x-rust',
        '.swift': 'text/x-swift',
        '.kt': 'text/x-kotlin',
        '.ts': 'text/x-typescript',
        '.yml': 'text/yaml',
        '.yaml': 'text/yaml',
        '.xml': 'text/xml',
        '.sh': 'text/x-shellscript',
        '.bat': 'text/x-batch',
        '.ps1': 'text/x-powershell',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.gif': 'image/gif',
        '.webp': 'image/webp',
        '.pdf': 'application/pdf',
        '.zip': 'application/zip',
        '.gz': 'application/x-gzip',
        '.tar': 'application/x-tar',
        '.rar': 'application/x-rar-compressed',
        '.7z': 'application/x-7z-compressed'
      };
      
      // If MIME is octet-stream, try to detect from extension
      if (mimetype === 'application/octet-stream' && extensionMap[ext]) {
        console.log(`   🔍 Detected from extension: ${extensionMap[ext]}`);
        mimetype = extensionMap[ext];
      }
      
      console.log(`   Final MIME type: ${mimetype}`);
      
      // Validate file
      if (!fileUtils.isValidFileType(mimetype)) {
        console.log('   Available MIME types:', Object.keys(fileConfig.allowedMimeTypes).slice(0, 10).join(', ') + '...');
        throw new Error(`File type not allowed: ${mimetype}`);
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
      
      // Create database record - FIX: Use 'mimetype' not 'mimeType'
      const fileRecord = await fileRepository.create({
        fileId,
        shareCode,
        fileName: fileUtils.sanitizeFilename(originalname),
        originalName: originalname,
        fileSize: size,
        formattedSize: fileUtils.formatFileSize(size),
        mimeType: mimetype,  // ← FIXED: was 'mimeType' now 'mimetype'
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
          fileExtension: ext
        }
      });
      
      console.log(`✅ File uploaded: ${fileRecord.fileName} (${fileRecord.formattedSize})`);
      
      return {
        fileId,
        shareCode,
        fileName: fileRecord.fileName,
        fileSize: fileRecord.formattedSize,
        mimeType: mimetype,  // ← FIXED
        expiresAt
      };
    } catch (error) {
      console.error('Error uploading file:', error);
      throw error;
    }
  }


  /*   async uploadFile(fileData, user, chat) {
    try {

    const { buffer, originalname, mimetype, size } = fileData;
    
    // DEBUG: Log the actual MIME type
    console.log('📁 File upload attempt:');
    console.log(`   Original name: ${originalname}`);
    console.log(`   Detected MIME type: ${mimetype}`);
    console.log(`   File size: ${size} bytes`);
    
    // Validate file
    const isValidType = fileUtils.isValidFileType(mimetype);
    console.log(`   Valid type: ${isValidType}`);
    
    if (!isValidType) {
      // Check if we can determine type from extension
      const ext = path.extname(originalname).toLowerCase();
      console.log(`   File extension: ${ext}`);
      
      // Add common extensions mapping
      const extensionMap = {
        '.txt': 'text/plain',
        '.js': 'text/javascript',
        '.json': 'application/json',
        '.html': 'text/html',
        '.css': 'text/css',
        '.md': 'text/x-markdown',
        '.py': 'text/x-python',
        '.java': 'text/x-java',
        '.c': 'text/x-c',
        '.cpp': 'text/x-c++',
        '.h': 'text/x-c',
        '.hpp': 'text/x-c++',
        '.sh': 'text/x-sh',
        '.bat': 'text/x-batch',
        '.ps1': 'text/x-powershell'
      };
      
      // If extension is known, suggest using it
      if (extensionMap[ext]) {
        console.log(`   💡 Tip: Add "${extensionMap[ext]}" to allowedMimeTypes in file.config.js`);
      }
      
      throw new Error(`File type not allowed: ${mimetype || 'unknown'}`);
    }
    
    if (!fileUtils.isValidFileSize(size)) {
      throw new Error(`File too large. Max size: ${fileUtils.formatFileSize(fileConfig.maxFileSize)}`);
    }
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
   */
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