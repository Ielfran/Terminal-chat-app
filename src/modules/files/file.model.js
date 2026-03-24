// src/modules/files/file.model.js
class File {
  static validate(fileData) {
    if (!fileData.fileName) {
      throw new Error('File name is required');
    }
    if (!fileData.fileSize || fileData.fileSize <= 0) {
      throw new Error('Invalid file size');
    }
    if (!fileData.mimeType) {  // ← FIXED: was 'mimeType' not 'mime_type'
      throw new Error('MIME type is required');
    }
    if (!fileData.userId) {
      throw new Error('User ID is required');
    }
    if (!fileData.chatId) {
      throw new Error('Chat ID is required');
    }
    return true;
  }

  static toResponse(file) {
    return {
      fileId: file.fileId,
      shareCode: file.shareCode,
      fileName: file.fileName,
      originalName: file.originalName,
      fileSize: file.fileSize,
      formattedSize: file.formattedSize,
      mimeType: file.mimeType,
      fileType: file.fileType,
      icon: file.icon,
      uploadedBy: file.uploadedBy,
      uploadedAt: file.uploadedAt,
      expiresAt: file.expiresAt,
      downloadCount: file.downloadCount,
      chatId: file.chatId,
      chatType: file.chatType,
      metadata: file.metadata
    };
  }
}

export default File;