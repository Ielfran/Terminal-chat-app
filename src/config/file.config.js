// src/config/file.config.js
export const fileConfig = {
  // Storage limits
  maxFileSize: 100 * 1024 * 1024, // 100 MB
  maxTotalStoragePerUser: 500 * 1024 * 1024, // 500 MB
  maxFilesPerUpload: 5,
  maxDailyUploads: 50,
  
  // File expiration
  fileExpirationDays: 7,
  
  // Allowed file types
  allowedMimeTypes: {
    // Images
    'image/jpeg': ['.jpg', '.jpeg'],
    'image/png': ['.png'],
    'image/gif': ['.gif'],
    'image/webp': ['.webp'],
    
    // Documents
    'application/pdf': ['.pdf'],
    'text/plain': ['.txt', '.log'],
    'application/msword': ['.doc'],
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
    
    // Code files
    'text/javascript': ['.js'],
    'text/x-python': ['.py'],
    'text/html': ['.html', '.htm'],
    'text/css': ['.css'],
    'application/json': ['.json'],
    
    // Archives
    'application/zip': ['.zip'],
    'application/x-gzip': ['.gz', '.tgz'],
    'application/x-rar-compressed': ['.rar']
  },
  
  // Blocked file types (security)
  blockedMimeTypes: [
    'application/x-msdownload',  // .exe
    'application/x-sh',          // .sh
    'application/x-bat',         // .bat
    'application/x-msi',         // .msi
    'application/x-executable',  // executables
    'text/x-shellscript'         // shell scripts
  ],
  
  // Storage paths
  uploadPath: process.env.FILE_UPLOAD_PATH || './uploads',
  tempPath: process.env.FILE_TEMP_PATH || './uploads/temp',
  
  // Thumbnail settings
  thumbnailSizes: {
    small: { width: 100, height: 100 },
    medium: { width: 300, height: 300 },
    large: { width: 800, height: 800 }
  }
};