/**
 * Send Test Email Script
 * Usage: node scripts/send-test-email.js [recipient@example.com]
 * 
 * Checks .env for configuration and sends a test email via the API.
 * Supports HTTPS and handles self-signed certificates if configured.
 */

const https = require('https');
const http = require('http');

// Load environment variables
try {
    process.loadEnvFile();
} catch (error) {
    if (error.code !== 'ENOENT') throw error;
}

const PORT = process.env.API_PORT || 3000;
const API_KEY = process.env.API_KEY;
const SSL_ENABLED = process.env.SSL_ENABLED === 'true';
const HOST = 'localhost';

const recipient = process.argv[2] || process.env.MAIL_TO;

if (!recipient) {
    console.error('❌ Error: No recipient specified.');
    console.error('Usage: node scripts/send-test-email.js <email@example.com>');
    process.exit(1);
}

if (!API_KEY) {
    console.error('❌ Error: API_KEY not found in .env');
    process.exit(1);
}

const payload = JSON.stringify({
    from: process.env.MAIL_FROM || 'test@example.com',
    to: [recipient],
    subject: `Test Email from ${SSL_ENABLED ? 'HTTPS' : 'HTTP'} API`,
    text: `This is a test email sent from the ${SSL_ENABLED ? 'HTTPS' : 'HTTP'} API server.\n\nTime: ${new Date().toISOString()}`,
    html: `<h1>Test Email</h1><p>This is a test email sent from the <b>${SSL_ENABLED ? 'HTTPS' : 'HTTP'}</b> API server.</p><p>Time: ${new Date().toISOString()}</p>`
});

const options = {
    hostname: HOST,
    port: PORT,
    path: '/emails',
    method: 'POST',
    headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${API_KEY}`,
        'Content-Length': Buffer.byteLength(payload)
    },
    // For self-signed certs in development
    rejectUnauthorized: false
};

console.log(`\n📧 Sending test email to: ${recipient}`);
console.log(`🌐 Target: ${SSL_ENABLED ? 'https' : 'http'}://${HOST}:${PORT}/emails`);

const req = (SSL_ENABLED ? https : http).request(options, (res) => {
    let data = '';

    res.on('data', (chunk) => {
        data += chunk;
    });

    res.on('end', () => {
        try {
            const json = JSON.parse(data);
            if (res.statusCode >= 200 && res.statusCode < 300) {
                console.log('\n✅ Email Sent Successfully!');
                console.log(`   ID: ${json.id}`);
                console.log(`   Time: ${json._meta?.response_time_ms}ms`);
            } else {
                console.log(`\n❌ Failed with Status ${res.statusCode}`);
                console.log('   Response:', JSON.stringify(json, null, 2));
            }
        } catch (e) {
            console.log(`\n❌ Failed to parse response (Status ${res.statusCode})`);
            console.log('   Body:', data);
        }
    });
});

req.on('error', (error) => {
    console.error('\n❌ Request Error:', error.message);
    if (error.code === 'ECONNREFUSED') {
        console.error('   Is the server running? (npm start)');
    }
});

req.write(payload);
req.end();
