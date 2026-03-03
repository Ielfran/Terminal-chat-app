/*
Session Document Structure:
{
  _id: ObjectId,
  sessionId: String (unique) - Format: "sess_64chars",
  userId: ObjectId (reference to users collection),
  
  // Tokens
  accessToken: String (unique) - The current valid access token,
  refreshToken: String (unique) - The current valid refresh token,
  
  // Device Information
  deviceInfo: {
    type: String,     // "mobile", "desktop", "tablet", "unknown"
    os: String,       // "Windows 10", "iOS 15", etc.
    browser: String,  // "Chrome 120", "Safari 17", etc.
    model: String,    // "iPhone 13", "Pixel 6", etc.
    vendor: String    // "Apple", "Samsung", etc.
  },
  ipAddress: String,
  userAgent: String,
  fingerprint: String, // Device fingerprint for additional security
  
  // Timestamps
  createdAt: Date,
  lastActive: Date,
  expiresAt: Date,
  
  // Status
  isActive: { type: Boolean, default: true },
  isValid: { type: Boolean, default: true },
  
  // Metadata
  loginMethod: String, // "password", "google", "github", etc.
  location: {          // Optional - if you add geoip later
    country: String,
    city: String,
    coordinates: Object
  }
}

Indexes to create:
- { sessionId: 1 } (unique)
- { accessToken: 1 } (unique)
- { refreshToken: 1 } (unique, sparse)
- { userId: 1, isActive: 1 }
- { expiresAt: 1 } (TTL index)
*/