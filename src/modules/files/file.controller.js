// src/modules/files/file.controller.js
import fileService from './file.service.js';
import multer from 'multer';

const upload = multer({ storage: multer.memoryStorage() });

export const uploadFile = [
  upload.single('file'),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
      }
      
      const chat = {
        id: req.body.chatId,
        type: req.body.chatType
      };
      
      const result = await fileService.uploadFile(req.file, req.user, chat);
      
      res.json({
        success: true,
        message: 'File uploaded successfully',
        data: result
      });
    } catch (error) {
      console.error('Upload error:', error);
      res.status(400).json({ error: error.message });
    }
  }
];

export const downloadFile = async (req, res) => {
  try {
    const { shareCode } = req.params;
    const userId = req.user.id;
    
    const { file, buffer } = await fileService.downloadFile(shareCode, userId);
    
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Content-Length', file.fileSize);
    
    res.send(buffer);
  } catch (error) {
    console.error('Download error:', error);
    res.status(404).json({ error: error.message });
  }
};

export const getFileInfo = async (req, res) => {
  try {
    const { shareCode } = req.params;
    const file = await fileService.getFileByShareCode(shareCode);
    
    res.json({
      success: true,
      data: {
        fileId: file.fileId,
        fileName: file.fileName,
        fileSize: file.formattedSize,
        mimeType: file.mimeType,
        uploadedBy: file.uploadedBy,
        uploadedAt: file.uploadedAt,
        expiresAt: file.expiresAt,
        downloadCount: file.downloadCount
      }
    });
  } catch (error) {
    console.error('File info error:', error);
    res.status(404).json({ error: error.message });
  }
};

export const getFilePreview = async (req, res) => {
  try {
    const { fileId } = req.params;
    const userId = req.user.id;
    
    const preview = await fileService.getFilePreview(fileId, userId);
    
    res.json({
      success: true,
      data: preview
    });
  } catch (error) {
    console.error('Preview error:', error);
    res.status(404).json({ error: error.message });
  }
};

export const getChatFiles = async (req, res) => {
  try {
    const { chatId, chatType } = req.params;
    const limit = parseInt(req.query.limit) || 20;
    
    const files = await fileService.getChatFiles(chatId, chatType, limit);
    
    res.json({
      success: true,
      data: files.map(f => ({
        fileId: f.fileId,
        shareCode: f.shareCode,
        fileName: f.fileName,
        fileSize: f.formattedSize,
        icon: f.icon,
        uploadedBy: f.uploadedBy,
        uploadedAt: f.uploadedAt,
        downloadCount: f.downloadCount
      }))
    });
  } catch (error) {
    console.error('Get chat files error:', error);
    res.status(500).json({ error: error.message });
  }
};

export const getUserFiles = async (req, res) => {
  try {
    const userId = req.user.id;
    const limit = parseInt(req.query.limit) || 20;
    
    const files = await fileService.getUserFiles(userId, limit);
    
    res.json({
      success: true,
      data: files
    });
  } catch (error) {
    console.error('Get user files error:', error);
    res.status(500).json({ error: error.message });
  }
};

export const deleteFile = async (req, res) => {
  try {
    const { fileId } = req.params;
    const userId = req.user.id;
    
    await fileService.deleteFile(fileId, userId);
    
    res.json({
      success: true,
      message: 'File deleted successfully'
    });
  } catch (error) {
    console.error('Delete file error:', error);
    res.status(400).json({ error: error.message });
  }
};
const fileController = {
  uploadFile,
  downloadFile,
  getFileInfo,
  getFilePreview,
  getChatFiles,
  getUserFiles,
  deleteFile
};

export default fileController;