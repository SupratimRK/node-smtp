/**
 * Test SSL Email Send
 * Usage: node scripts/test-ssl-send.js [recipient]
 * 
 * Verifies that the API server is reachable via HTTPS and sends a test email.
 * This script forces HTTPS connection (unlike send-test-email.js which adapts).
 */

const https = require('https');
const fs = require('fs');
const path = require('path');

// Load environment variables
try {
    process.loadEnvFile();
} catch (error) {
    if (error.code === 'ENOENT') {
        console.error('\n❌ Error: .env file not found.');
        console.error('Please create a .env file in the project root with the required environment variables.');
        process.exit(1);
    } else {
        throw error;
    }
}

const PORT = process.env.API_PORT || 3000;
const API_KEY = process.env.API_KEY;
const RECIPIENT = process.argv[2] || process.env.MAIL_TO;

console.log('🔒 Testing Secure API (HTTPS) Email Send...');

if (process.env.SSL_ENABLED !== 'true') {
    console.log('\x1b[33m⚠️  WARNING: SSL_ENABLED is not set to "true" in .env. The server might not be listening on HTTPS.\x1b[0m');
}

if (!RECIPIENT) {
    console.error('\x1b[31m❌ Error: No recipient specified.\x1b[0m');
    console.log('Usage: node scripts/test-ssl-send.js <email@example.com>');
    process.exit(1);
}

if (!API_KEY) {
    console.error('\x1b[31m❌ Error: API_KEY not found in .env\x1b[0m');
    process.exit(1);
}

const payload = JSON.stringify({
    from: process.env.MAIL_FROM || 'test-ssl@example.com',
    to: [RECIPIENT],
    subject: '🔒 SSL/HTTPS API Test',
    html: `
        <div style="font-family: sans-serif; padding: 20px; border: 1px solid #4CAF50; border-radius: 5px;">
            <h2 style="color: #4CAF50;">Secure Delivery Test</h2>
            <p>This email was submitted to the API over a <strong>Secure HTTPS Connection</strong>.</p>
            <p>Timestamp: ${new Date().toISOString()}</p>
        </div>
    `,
    text: `Secure Delivery Test\n\nThis email was submitted to the API over a Secure HTTPS Connection.\nTimestamp: ${new Date().toISOString()}`
});

const options = {
    hostname: 'localhost',
    port: PORT,
    path: '/emails',
    method: 'POST',
    headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${API_KEY}`,
        'Content-Length': Buffer.byteLength(payload) // Correctly count bytes for UTF-8
    },
    // By default, we allow self-signed certs for local testing.
    // Set REJECT_UNAUTHORIZED=true environment variable to strictly check.
    rejectUnauthorized: process.env.REJECT_UNAUTHORIZED === 'true'
};

console.log(`\n📤 Connecting to https://localhost:${PORT}/emails...`);

const req = https.request(options, (res) => {
    let data = '';

    res.on('data', (chunk) => {
        data += chunk;
    });

    res.on('end', () => {
        try {
            const json = JSON.parse(data);
            if (res.statusCode >= 200 && res.statusCode < 300) {
                console.log('\n\x1b[32m✅ SUCCESS: Email submitted over HTTPS!\x1b[0m');
                console.log(`   Message ID: ${json.id}`);
                console.log(`   Response Time: ${json._meta?.response_time_ms}ms`);
            } else {
                console.log(`\n\x1b[31m❌ FAILED: Server returned status ${res.statusCode}\x1b[0m`);
                console.log('   Response:', JSON.stringify(json, null, 2));
            }
        } catch (e) {
            console.log(`\n\x1b[31m❌ ERROR: Invalid JSON response (Status ${res.statusCode})\x1b[0m`);
            console.log('   Body:', data);
        }
    });
});

req.on('error', (error) => {
    console.error(`\n\x1b[31m❌ CONNECTION ERROR: ${error.message}\x1b[0m`);
    if (error.code === 'ECONNREFUSED') {
        console.log('   Is the server running?');
    } else if (error.code === 'ERR_SSL_PROTOCOL_ERROR') {
        console.log('   The server might be running HTTP instead of HTTPS.');
        console.log('   Check SSL_ENABLED=true in .env and restart server.');
    }
});

req.write(payload);
req.end();
