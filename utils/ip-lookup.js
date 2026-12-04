// utils/ip-lookup.js
const http = require('http');
const { db } = require('../db');

const LOOKUP_CACHE_DAYS = 7;
const REQUEST_TIMEOUT_MS = 5000;

/**
 * Normalise an IP address:
 * - Strip IPv4‑mapped prefix (::ffff:)
 * - Trim whitespace
 */
function normalizeIP(ip) {
  if (!ip) return '';
  let clean = ip.trim();
  if (clean.startsWith('::ffff:')) {
    clean = clean.substring(7);
  }
  return clean;
}

/**
 * Check if an IP address is private / local / link‑local.
 * Handles IPv4, IPv4‑mapped, and common IPv6 ranges.
 */
function isPrivateIP(ip) {
  if (!ip) return true;

  const clean = normalizeIP(ip);

  // IPv4 private ranges
  if (/^127\./.test(clean)) return true;                     // loopback
  if (/^10\./.test(clean)) return true;                      // 10.0.0.0/8
  if (/^192\.168\./.test(clean)) return true;                // 192.168.0.0/16
  if (/^169\.254\./.test(clean)) return true;                // link-local
  if (/^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(clean)) return true; // 172.16.0.0/12

  // IPv6 private / link‑local / unique‑local
  if (/^::1$/.test(clean)) return true;                      // loopback
  if (/^fc00:/i.test(clean)) return true;                    // unique local (fc00::/7)
  if (/^fd00:/i.test(clean)) return true;                    // unique local (fd00::/8)
  if (/^fe80:/i.test(clean)) return true;                    // link-local

  return false;
}

/**
 * Lookup IP using ip-api.com (free, no API key)
 */
function lookupIP(ip) {
  return new Promise((resolve, reject) => {
    const clean = normalizeIP(ip);
    if (!clean || isPrivateIP(clean)) {
      return resolve(null);
    }

    const url = `http://ip-api.com/json/${encodeURIComponent(clean)}?fields=status,message,country,countryCode,region,regionName,city,zip,lat,lon,timezone,isp,org,as,proxy,hosting,query`;

    const request = http.get(url, (response) => {
      let data = '';
      response.on('data', chunk => data += chunk);
      response.on('end', () => {
        try {
          const result = JSON.parse(data);
          if (result.status === 'success') {
            resolve({
              ip: result.query || clean,
              country: result.country || null,
              country_code: result.countryCode || null,
              region: result.region || null,
              region_name: result.regionName || null,
              city: result.city || null,
              postal_code: result.zip || null,
              latitude: result.lat || null,
              longitude: result.lon || null,
              timezone: result.timezone || null,
              isp: result.isp || null,
              organization: result.org || null,
              asn: result.as || null,
              vpn_detected: result.proxy === true ? 1 : 0,
              proxy_detected: result.proxy === true ? 1 : 0,
              hosting_detected: result.hosting === true ? 1 : 0,
              accuracy_km: null,
            });
          } else {
            resolve(null);
          }
        } catch (err) {
          reject(err);
        }
      });
    });

    // Timeout handling
    request.setTimeout(REQUEST_TIMEOUT_MS, () => {
      request.destroy();
      resolve(null);
    });

    request.on('error', (err) => {
      request.destroy();
      reject(err);
    });
  });
}

/**
 * Update user location data, with caching and normalisation.
 */
async function updateUserLocation(userId, ipAddress) {
  if (!userId) return null;

  // Normalise the IP before anything else
  const cleanIp = normalizeIP(ipAddress);
  if (!cleanIp) return null;

  try {
    const user = db.prepare('SELECT ip_address, last_ip_lookup FROM users WHERE id = ?').get(userId);
    if (!user) return null;

    const now = new Date();
    const lastLookup = user.last_ip_lookup ? new Date(user.last_ip_lookup) : null;
    const daysSinceLookup = lastLookup ? (now - lastLookup) / (1000 * 60 * 60 * 24) : Infinity;
    const ipChanged = user.ip_address !== cleanIp;

    // Skip lookup if IP hasn't changed and cache is fresh
    if (!ipChanged && daysSinceLookup < LOOKUP_CACHE_DAYS) {
      // Return existing data (if any)
      return db.prepare(`
        SELECT ip_address, country, country_code, region, region_name, city, postal_code,
               latitude, longitude, timezone, isp, organization, asn,
               vpn_detected, proxy_detected, hosting_detected, accuracy_km, last_ip_lookup
        FROM users WHERE id = ?
      `).get(userId);
    }

    // Perform lookup (will return null for private IPs)
    const location = await lookupIP(cleanIp);
    if (!location) {
      // Still store the IP (normalised) and timestamp
      db.prepare(`
        UPDATE users SET ip_address = ?, last_ip_lookup = ? WHERE id = ?
      `).run(cleanIp, now.toISOString(), userId);
      return null;
    }

    // Store all location fields
    const stmt = db.prepare(`
      UPDATE users SET
        ip_address = ?,
        country = ?,
        country_code = ?,
        region = ?,
        region_name = ?,
        city = ?,
        postal_code = ?,
        latitude = ?,
        longitude = ?,
        timezone = ?,
        isp = ?,
        organization = ?,
        asn = ?,
        vpn_detected = ?,
        proxy_detected = ?,
        hosting_detected = ?,
        accuracy_km = ?,
        last_ip_lookup = ?
      WHERE id = ?
    `);
    stmt.run(
      location.ip,
      location.country,
      location.country_code,
      location.region,
      location.region_name,
      location.city,
      location.postal_code,
      location.latitude,
      location.longitude,
      location.timezone,
      location.isp,
      location.organization,
      location.asn,
      location.vpn_detected,
      location.proxy_detected,
      location.hosting_detected,
      location.accuracy_km,
      now.toISOString(),
      userId
    );
    return location;
  } catch (err) {
    console.error('[updateUserLocation] ERROR:', err);
    return null;
  }
}

module.exports = { normalizeIP, isPrivateIP, lookupIP, updateUserLocation };