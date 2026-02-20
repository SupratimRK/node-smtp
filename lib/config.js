/**
 * Configuration Module
 * Centralizes environment variable reading and default values.
 */

const path = require('path');
const fs = require('fs');

// Load environment variables if not already loaded
if (!process.env.MAIL_DOMAIN) {
    try {
        process.loadEnvFile();
    } catch (e) {
        // Ignore if .env missing or already loaded
    }
}

// Helper to find key path
function findKeyPath(filename) {
    const keysPath = path.join(process.cwd(), 'keys', filename);
    const rootPath = path.join(process.cwd(), filename);
    
    if (fs.existsSync(keysPath)) return keysPath;
    if (fs.existsSync(rootPath)) return rootPath;
    return keysPath; // Default
}

const config = {
    // Network
    ipv4: process.env.MAIL_IPV4 || null,
    ipv6: process.env.MAIL_IPV6 || null,
    ipPreference: (process.env.MAIL_IP_PREFERENCE || 'auto').toLowerCase(), // 'ipv4', 'ipv6', 'auto'

    // Domain & Identity
    domain: process.env.MAIL_DOMAIN,
    hostname: process.env.MAIL_HOSTNAME || process.env.MAIL_DOMAIN,
    selector: process.env.DKIM_SELECTOR,
    defaultFrom: process.env.MAIL_FROM,

    // Keys
    privateKeyPath: process.env.DKIM_PRIVATE_KEY_PATH || findKeyPath('private.pem'),
    
    // Connection Pooling
    pool: {
        enabled: process.env.POOL_ENABLED !== 'false', // Default true
        maxConnections: parseInt(process.env.POOL_MAX_CONNECTIONS) || 5,
        maxMessages: parseInt(process.env.POOL_MAX_MESSAGES) || 100,
        rateDelta: parseInt(process.env.POOL_RATE_DELTA) || 1000,
        rateLimit: parseInt(process.env.POOL_RATE_LIMIT) || 10,
        idleTimeout: parseInt(process.env.POOL_IDLE_TIMEOUT) || 30000,
    },

    // TLS
    tls: {
        rejectUnauthorized: process.env.SMTP_TLS_REJECT_UNAUTHORIZED === 'true'
    },

    // SMTP Relay (Optional)
    smtp: {
        host: process.env.SMTP_HOST || null,
        port: parseInt(process.env.SMTP_PORT) || 587,
        user: process.env.SMTP_USER || null,
        pass: process.env.SMTP_PASS || null,
        secure: process.env.SMTP_SECURE === 'true'
    }
};

module.exports = config;
