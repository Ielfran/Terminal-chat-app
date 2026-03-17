// src/utils/geo.utils.js
import geoip from 'geoip-lite';

class GeoUtils {
  getLocationFromIP(ip) {
    try {
      // Skip localhost
      if (ip === '127.0.0.1' || ip === '::1' || ip.startsWith('192.168.') || ip.startsWith('10.')) {
        return {
          country: 'Local',
          countryCode: 'LO',
          city: 'Localhost',
          region: 'Development',
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          latitude: null,
          longitude: null,
          isLocal: true
        };
      }

      const geo = geoip.lookup(ip);
      
      if (geo) {
        return {
          country: geo.country,
          countryCode: geo.country,
          city: geo.city,
          region: geo.region,
          timezone: geo.timezone,
          latitude: geo.ll?.[0],
          longitude: geo.ll?.[1],
          isLocal: false
        };
      }
      
      return {
        country: 'Unknown',
        countryCode: 'XX',
        city: 'Unknown',
        region: 'Unknown',
        timezone: 'Unknown',
        latitude: null,
        longitude: null,
        isLocal: false
      };
    } catch (error) {
      console.error('Geolocation error:', error);
      return {
        country: 'Unknown',
        countryCode: 'XX',
        city: 'Unknown',
        region: 'Unknown',
        timezone: 'Unknown',
        latitude: null,
        longitude: null
      };
    }
  }

  // Get flag emoji from country code
  getFlagEmoji(countryCode) {
    if (!countryCode || countryCode === 'XX' || countryCode === 'LO') return '🏳️';
    
    // Convert country code to flag emoji (e.g., US -> 🇺🇸)
    const codePoints = countryCode
      .toUpperCase()
      .split('')
      .map(char => 127397 + char.charCodeAt());
    
    return String.fromCodePoint(...codePoints);
  }

  // Format location string
  formatLocation(location) {
    if (location.isLocal) return 'Local Development';
    if (location.city && location.city !== 'Unknown') {
      return `${location.city}, ${location.country}`;
    }
    return location.country || 'Unknown Location';
  }
}

export default new GeoUtils();