import path from 'path';
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const fileConfig = {
  // Storage limits
  maxFileSize: 100 * 1024 * 1024, // 100 MB
  maxTotalStoragePerUser: 500 * 1024 * 1024, // 500 MB
  maxFilesPerUpload: 5,
  maxDailyUploads: 50,
  
  // File expiration
  fileExpirationDays: 7,
   allowedMimeTypes: {
    // Text files - ADD application/octet-stream for text files
    'application/octet-stream': ['.txt', '.log', '.text', '.js', '.json', '.html', '.css', '.md', '.py', '.java', '.c', '.cpp', '.h', '.yml', '.yaml', '.xml', '.sh', '.bat', '.ps1'],
    'text/plain': ['.txt', '.log', '.text'],
    'text/x-log': ['.log'],
    
    // Images
    'image/jpeg': ['.jpg', '.jpeg'],
    'image/png': ['.png'],
    'image/gif': ['.gif'],
    'image/webp': ['.webp'],
    
    // Documents
    'application/pdf': ['.pdf'],
    'application/msword': ['.doc'],
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
    'application/rtf': ['.rtf'],
    
    // Code files
    'text/javascript': ['.js', '.mjs'],
    'text/x-python': ['.py'],
    'text/html': ['.html', '.htm'],
    'text/css': ['.css'],
    'application/json': ['.json'],
    'text/x-java': ['.java'],
    'text/x-c': ['.c', '.h'],
    'text/x-c++': ['.cpp', '.hpp'],
    'text/x-ruby': ['.rb'],
    'text/x-php': ['.php'],
    'text/x-go': ['.go'],
    'text/x-rust': ['.rs'],
    'text/x-swift': ['.swift'],
    'text/x-kotlin': ['.kt'],
    'text/x-typescript': ['.ts'],
    'text/x-markdown': ['.md', '.markdown'],
    'text/x-yaml': ['.yml', '.yaml'],
    'text/xml': ['.xml'],
    'text/x-sh': ['.sh', '.bash'],
    'text/x-batch': ['.bat', '.cmd'],
    'text/x-powershell': ['.ps1'],
    
    // Archives
    'application/zip': ['.zip'],
    'application/x-gzip': ['.gz', '.tgz'],
    'application/x-rar-compressed': ['.rar'],
    'application/x-7z-compressed': ['.7z'],
    'application/x-tar': ['.tar'],
  },
  
  // Blocked file types (security)
  blockedMimeTypes: [
    'application/x-msdownload',  // .exe
    'application/x-executable',  // executables
  ],
/*   
  // Blocked file types (security)
  blockedMimeTypes: [
    'application/x-msdownload',  // .exe
    'application/x-sh',          // .sh
    'application/x-bat',         // .bat
    'application/x-msi',         // .msi
    'application/x-executable',  // executables
    'text/x-shellscript'         // shell scripts
  ],
   */
  // Storage paths
  uploadPath: process.env.FILE_UPLOAD_PATH || path.join(__dirname, '../uploads'),
  tempPath: process.env.FILE_TEMP_PATH || './uploads/temp',
  
  // Thumbnail settings
  thumbnailSizes: {
    small: { width: 100, height: 100 },
    medium: { width: 300, height: 300 },
    large: { width: 800, height: 800 }
  }
};