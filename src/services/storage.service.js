// src/services/storage.service.js
import fs from 'fs/promises';
import path from 'path';
import { fileConfig } from '../config/file.config.js';
import fileUtils from '../utils/file.utils.js';

class StorageService {
  constructor() {
    this.uploadPath = fileConfig.uploadPath;
    this.tempPath = fileConfig.tempPath;
    this.ensureDirectories();
  }

  async ensureDirectories() {
    try {
      await fs.mkdir(this.uploadPath, { recursive: true });
      await fs.mkdir(this.tempPath, { recursive: true });
    } catch (error) {
      console.error('Error creating directories:', error);
    }
  }

  async saveFile(fileBuffer, fileId, originalName) {
    try {
      const storagePath = fileUtils.getStoragePath(fileId, originalName);
      const fullPath = path.join(this.uploadPath, storagePath);
      
      // Ensure directory exists
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      
      // Save file
      await fs.writeFile(fullPath, fileBuffer);
      
      console.log(`✅ File saved: ${fullPath}`);
      return storagePath;
    } catch (error) {
      console.error('Error saving file:', error);
      throw error;
    }
  }

  async getFile(storagePath) {
    try {
      const fullPath = path.join(this.uploadPath, storagePath);
      const fileBuffer = await fs.readFile(fullPath);
      return fileBuffer;
    } catch (error) {
      console.error('Error reading file:', error);
      throw error;
    }
  }

  async deleteFile(storagePath) {
    try {
      const fullPath = path.join(this.uploadPath, storagePath);
      await fs.unlink(fullPath);
      console.log(`✅ File deleted: ${fullPath}`);
    } catch (error) {
      console.error('Error deleting file:', error);
    }
  }

  async fileExists(storagePath) {
    try {
      const fullPath = path.join(this.uploadPath, storagePath);
      await fs.access(fullPath);
      return true;
    } catch {
      return false;
    }
  }

  async getFileStats(storagePath) {
    try {
      const fullPath = path.join(this.uploadPath, storagePath);
      const stats = await fs.stat(fullPath);
      return stats;
    } catch (error) {
      console.error('Error getting file stats:', error);
      return null;
    }
  }

  async cleanupTempFiles() {
    try {
      const files = await fs.readdir(this.tempPath);
      const now = Date.now();
      const oneHourAgo = now - 60 * 60 * 1000;
      
      for (const file of files) {
        const filePath = path.join(this.tempPath, file);
        const stats = await fs.stat(filePath);
        if (stats.mtimeMs < oneHourAgo) {
          await fs.unlink(filePath);
        }
      }
    } catch (error) {
      console.error('Error cleaning temp files:', error);
    }
  }
}

export default new StorageService();