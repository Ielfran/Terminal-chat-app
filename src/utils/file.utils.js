// src/utils/file.utils.js
import crypto from 'crypto';
import path from 'path';
import { fileConfig } from '../config/file.config.js';

class FileUtils {
  /**
   * Generate unique file ID
   */
  generateFileId() {
    return crypto.randomBytes(12).toString('hex');
  }

  /**
   * Generate secure share code
   */
  generateShareCode() {
    return crypto.randomBytes(8).toString('hex');
  }

  /**
   * Get file extension from mimetype
   */
  getExtension(mimeType) {
    const extensions = fileConfig.allowedMimeTypes[mimeType];
    return extensions ? extensions[0] : '';
  }

  /**
   * Format file size for display
   */
  formatFileSize(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }

  /**
   * Validate file type
   */
  isValidFileType(mimeType) {
    // Check blocked types first
    if (fileConfig.blockedMimeTypes.includes(mimeType)) {
      return false;
    }
    // Check allowed types
    return !!fileConfig.allowedMimeTypes[mimeType];
  }

  /**
   * Validate file size
   */
  isValidFileSize(size) {
    return size <= fileConfig.maxFileSize;
  }

  /**
   * Get file preview (first N lines for text files)
   */
  async getTextPreview(buffer, maxLines = 20) {
    const text = buffer.toString('utf8');
    const lines = text.split('\n').slice(0, maxLines);
    return lines.join('\n');
  }

  /**
   * Generate ASCII art preview for images
   * (Simplified version - you can use libraries like 'ascii-art' for better results)
   */
  async getImagePreview(buffer, width = 60) {
    // This is a simplified placeholder
    // For production, use libraries like 'sharp' + 'ascii-art'
    const size = buffer.length;
    const rows = 10;
    const cols = 40;
    
    let ascii = '';
    for (let i = 0; i < rows; i++) {
      ascii += '░'.repeat(cols) + '\n';
    }
    
    return {
      ascii,
      info: {
        size: this.formatFileSize(size),
        dimensions: 'Unknown'
      }
    };
  }

  /**
   * Get file type category
   */
  getFileCategory(mimeType) {
    if (mimeType.startsWith('image/')) return 'image';
    if (mimeType === 'application/pdf') return 'pdf';
    if (mimeType.startsWith('text/')) return 'text';
    if (mimeType.includes('javascript') || mimeType.includes('python') || mimeType.includes('html')) return 'code';
    if (mimeType.includes('zip') || mimeType.includes('gzip') || mimeType.includes('rar')) return 'archive';
    return 'document';
  }

  /**
   * Get icon for file type
   */
  getFileIcon(mimeType) {
    const category = this.getFileCategory(mimeType);
    const icons = {
      image: '🖼️',
      pdf: '📄',
      text: '📝',
      code: '💻',
      archive: '📦',
      document: '📎'
    };
    return icons[category] || '📁';
  }

  /**
   * Sanitize filename
   */
  sanitizeFilename(filename) {
    return filename
      .replace(/[^a-zA-Z0-9.-]/g, '_')
      .replace(/_+/g, '_');
  }

  /**
   * Generate file path
   */
  getStoragePath(fileId, originalName) {
    const date = new Date();
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const ext = path.extname(originalName);
    return `${year}/${month}/${fileId}${ext}`;
  }

  
/**
 * Get file type from extension (fallback for missing MIME types)
 */
  getMimeTypeFromExtension(filename) {
    const ext = path.extname(filename).toLowerCase();
    const mimeMap = {
      '.txt': 'text/plain',
      '.log': 'text/plain',
      '.js': 'text/javascript',
      '.mjs': 'text/javascript',
      '.json': 'application/json',
      '.html': 'text/html',
      '.htm': 'text/html',
      '.css': 'text/css',
      '.md': 'text/x-markdown',
      '.py': 'text/x-python',
      '.java': 'text/x-java',
      '.c': 'text/x-c',
      '.h': 'text/x-c',
      '.cpp': 'text/x-c++',
      '.hpp': 'text/x-c++',
      '.rb': 'text/x-ruby',
      '.php': 'text/x-php',
      '.go': 'text/x-go',
      '.rs': 'text/x-rust',
      '.swift': 'text/x-swift',
      '.kt': 'text/x-kotlin',
      '.ts': 'text/x-typescript',
      '.yml': 'text/x-yaml',
      '.yaml': 'text/x-yaml',
      '.xml': 'text/xml',
      '.sh': 'text/x-sh',
      '.bash': 'text/x-sh',
      '.bat': 'text/x-batch',
      '.cmd': 'text/x-batch',
      '.ps1': 'text/x-powershell',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.pdf': 'application/pdf',
      '.doc': 'application/msword',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      '.zip': 'application/zip',
      '.gz': 'application/x-gzip',
      '.tar': 'application/x-tar',
      '.rar': 'application/x-rar-compressed',
      '.7z': 'application/x-7z-compressed'
    };
    
    return mimeMap[ext] || null;
  }
}

export default new FileUtils();