/**
 * Direct SMTP Email API Server
 * Drop-in replacement for email sending APIs
 * 
 * Endpoints:
 *   POST /emails - Send an email
 *   POST /emails/batch - Batch send emails
 *   GET /health  - Health check endpoint
 */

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

const express = require('express');
const https = require('https');
const fs = require('fs');
const crypto = require('crypto');
const EmailService = require('./lib/email-service');

const LocalSMTPServer = require('./lib/smtp-server');

const app = express();
const PORT = process.env.API_PORT || 3000;
const API_KEY = process.env.API_KEY;
const API_KEY_PREFIX = 'msk_';

// Validate API_KEY is set and has correct format
if (!API_KEY) {
    console.error('\n❌ ERROR: API_KEY environment variable is required');
    console.error('   Please set API_KEY in your .env file');
    console.error('   Format: msk_xxxxxxxxxxxxxxxxxxxxxxxx');
    process.exit(1);
}

if (!API_KEY.startsWith(API_KEY_PREFIX)) {
    console.error('\n❌ ERROR: API_KEY must start with "msk_" prefix');
    console.error(`   Current key starts with: "${API_KEY.substring(0, 4)}..."`);
    console.error('   Expected format: msk_xxxxxxxxxxxxxxxxxxxxxxxx');
    process.exit(1);
}

// Initialize email service
const emailService = new EmailService();

// Initialize Local SMTP Server
let smtpServer;
try {
    smtpServer = new LocalSMTPServer(emailService);
    smtpServer.start();
} catch (err) {
    console.error('Failed to initialize SMTP server:', err);
}

// Middleware
app.use(express.json({ limit: '10mb' }));

// Request logging middleware
app.use((req, res, next) => {
    const timestamp = new Date().toISOString();
    console.log(`[${timestamp}] ${req.method} ${req.path}`);
    next();
});



// Generate a simple request ID using crypto
function generateRequestId() {
    return crypto.randomBytes(16).toString('hex');
}

// API Key Authentication Middleware
const authenticate = (req, res, next) => {
    const authHeader = req.headers.authorization;
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({
            statusCode: 401,
            message: 'Missing or invalid Authorization header',
            name: 'missing_api_key'
        });
    }

    const token = authHeader.replace('Bearer ', '');
    
    // Validate key format (must start with msk_)
    if (!token.startsWith(API_KEY_PREFIX)) {
        return res.status(403).json({
            statusCode: 403,
            message: 'Invalid API key format. Keys must start with "msk_"',
            name: 'invalid_api_key_format'
        });
    }

    if (token !== API_KEY) {
        return res.status(403).json({
            statusCode: 403,
            message: 'Invalid API key',
            name: 'invalid_api_key'
        });
    }

    next();
};

// ============================================
// HEALTH CHECK
// ============================================
app.get('/health', (req, res) => {
    const health = emailService.checkHealth();
    res.status(health.healthy ? 200 : 503).json(health);
});

// ============================================
// SEND EMAIL - POST /emails
// ============================================
app.post('/emails', authenticate, async (req, res) => {
    const startTime = Date.now();
    const requestId = generateRequestId();

    try {
        const payload = req.body;

        // Validate required fields
        const errors = [];
        if (!payload.from && !process.env.MAIL_FROM) {
            errors.push({ field: 'from', message: 'from is required' });
        }
        if (!payload.to) {
            errors.push({ field: 'to', message: 'to is required' });
        }
        if (!payload.subject) {
            errors.push({ field: 'subject', message: 'subject is required' });
        }
        if (!payload.html && !payload.text) {
            errors.push({ field: 'html/text', message: 'Either html or text is required' });
        }

        if (errors.length > 0) {
            return res.status(422).json({
                statusCode: 422,
                message: 'Validation failed',
                name: 'validation_error',
                errors
            });
        }

        // Send email
        const result = await emailService.send(payload);

        const responseTime = Date.now() - startTime;

        if (result.success) {
            // Success response
            return res.status(200).json({
                id: result.id || requestId,
                object: 'email',
                to: Array.isArray(payload.to) ? payload.to : [payload.to],
                from: payload.from || process.env.MAIL_FROM,
                created_at: new Date().toISOString(),
                _meta: {
                    request_id: requestId,
                    response_time_ms: responseTime,
                    summary: result.summary
                }
            });
        } else {
            // Partial or complete failure
            return res.status(500).json({
                statusCode: 500,
                message: 'Email delivery failed',
                name: 'delivery_failed',
                details: result.results.filter(r => !r.success).map(r => ({
                    recipient: r.recipient,
                    error: r.error
                })),
                _meta: {
                    request_id: requestId,
                    response_time_ms: responseTime,
                    summary: result.summary
                }
            });
        }

    } catch (error) {
        console.error('Email send error:', error);
        return res.status(500).json({
            statusCode: 500,
            message: error.message,
            name: 'internal_error'
        });
    }
});

// ============================================
// GET EMAIL (Stub - for API compatibility)
// ============================================
app.get('/emails/:id', authenticate, (req, res) => {
    res.status(501).json({
        statusCode: 501,
        message: 'Email retrieval not implemented',
        name: 'not_implemented'
    });
});

// ============================================
// BATCH SEND
// ============================================
app.post('/emails/batch', authenticate, async (req, res) => {
    const startTime = Date.now();
    const requestId = generateRequestId();

    try {
        const emails = req.body;

        if (!Array.isArray(emails)) {
            return res.status(422).json({
                statusCode: 422,
                message: 'Request body must be an array of email objects',
                name: 'validation_error'
            });
        }

        if (emails.length > 100) {
            return res.status(422).json({
                statusCode: 422,
                message: 'Maximum of 100 emails per batch',
                name: 'validation_error'
            });
        }

        const results = [];
        for (const email of emails) {
            try {
                const result = await emailService.send(email);
                results.push({
                    id: result.id || generateRequestId(),
                    success: result.success,
                    error: result.success ? undefined : result.results.find(r => !r.success)?.error
                });
            } catch (err) {
                results.push({
                    id: null,
                    success: false,
                    error: { type: 'VALIDATION_ERROR', message: err.message }
                });
            }
        }

        const responseTime = Date.now() - startTime;

        return res.status(200).json({
            data: results,
            _meta: {
                request_id: requestId,
                response_time_ms: responseTime,
                total: emails.length,
                successful: results.filter(r => r.success).length,
                failed: results.filter(r => !r.success).length
            }
        });

    } catch (error) {
        console.error('Batch send error:', error);
        return res.status(500).json({
            statusCode: 500,
            message: error.message,
            name: 'internal_error'
        });
    }
});

// ============================================
// VERIFY EMAIL - POST /verify
// ============================================
app.post('/verify', authenticate, async (req, res) => {
    const startTime = Date.now();
    const requestId = generateRequestId();

    try {
        const { email } = req.body;

        if (!email) {
            return res.status(422).json({
                statusCode: 422,
                message: 'Email is required',
                name: 'validation_error'
            });
        }

        const result = await emailService.verifyEmail(email);

        const responseTime = Date.now() - startTime;

        return res.status(200).json({
            data: result,
            _meta: {
                request_id: requestId,
                response_time_ms: responseTime
            }
        });

    } catch (error) {
        console.error('Email verification error:', error);
        return res.status(500).json({
            statusCode: 500,
            message: error.message,
            name: 'internal_error'
        });
    }
});

// ============================================
// 404 Handler
// ============================================
app.use((req, res) => {
    res.status(404).json({
        statusCode: 404,
        message: `Cannot ${req.method} ${req.path}`,
        name: 'not_found'
    });
});

// ============================================
// ERROR Handler
// ============================================
app.use((err, req, res, next) => {
    console.error('Server error:', err);
    res.status(500).json({
        statusCode: 500,
        message: 'Internal Server Error',
        name: 'internal_error'
    });
});

// ============================================
// START SERVER
// ============================================

let server;
let protocol = 'http';
let sslEnabled = process.env.SSL_ENABLED === 'true';

if (sslEnabled) {
    try {
        const keyPath = process.env.SSL_KEY_PATH || 'keys/key.pem';
        const certPath = process.env.SSL_CERT_PATH || 'keys/cert.pem';

        if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
            console.error('\n❌ SSL Error: Certificate files not found');
            console.error(`   Key:  ${keyPath}`);
            console.error(`   Cert: ${certPath}`);
            console.error('   Please generate keys or set SSL_ENABLED=false');
            process.exit(1);
        }

        const options = {
            key: fs.readFileSync(keyPath),
            cert: fs.readFileSync(certPath)
        };

        server = https.createServer(options, app).listen(PORT);
        protocol = 'https';
    } catch (err) {
        console.error('\n❌ SSL Error:', err.message);
        process.exit(1);
    }
} else {
    server = app.listen(PORT);
}

server.on('listening', () => {
    console.log('\n' + '═'.repeat(60));
    console.log('  📧 DIRECT SMTP EMAIL API SERVER');
    console.log('═'.repeat(60));
    console.log(`  🌐 HTTP API: ${protocol}://localhost:${PORT}`);
    if (smtpServer) {
        console.log(`  📬 SMTP Port: ${smtpServer.port} (Connect your app here)`);
        console.log(`     Auth:      User='${process.env.INCOMING_SMTP_USER || 'api'}' Pass='${process.env.INCOMING_SMTP_PASS ? '******' : 'API_KEY'}'`);
    }
    console.log(`  🚀 Mode:     ${emailService.config.smtp.host ? 'RELAY (via ' + emailService.config.smtp.host + ')' : 'DIRECT SEND'}`);
    console.log('─'.repeat(60));
    console.log('  Endpoints:');
    console.log('    POST /emails       - Send email');
    console.log('    POST /emails/batch - Batch send emails');
    console.log('    POST /verify       - Verify email existence');
    console.log('    GET  /health       - Health check');
    console.log('─'.repeat(60));
    console.log('  Network:');
    console.log(`    Primary IP:        ${emailService.localAddress || 'none'}`);
    console.log(`    IP Preference:     ${emailService.config.ipPreference}`);
    console.log(`    Failover:          ${emailService.ipAddresses.length > 1 ? 'ENABLED' : 'DISABLED'}`);
    if (emailService.ipAddresses.length > 1) {
        console.log(`    Fallback IP:       ${emailService.ipAddresses[1]}`);
    }
    console.log('─'.repeat(60));
    console.log('  Security:');
    console.log(`    API Server:        ${sslEnabled ? 'HTTPS' : 'HTTP'}`);
    console.log(`    SMTP TLS:          ${emailService.config.tls.rejectUnauthorized ? 'Strict (Reject Unauthorized)' : 'Relaxed (Accept Unauthorized)'}`);
    console.log('─'.repeat(60));
    const poolEnabled = emailService.config.pool.enabled;
    console.log(`  Connection Pooling:  ${poolEnabled ? 'ENABLED' : 'DISABLED'}`);
    if (poolEnabled) {
        console.log(`    Max connections:   ${emailService.config.pool.maxConnections} per MX host`);
        console.log(`    Max messages:      ${emailService.config.pool.maxMessages} per connection`);
        console.log(`    Rate limit:        ${emailService.config.pool.rateLimit} msgs/${emailService.config.pool.rateDelta}ms`);
    }
    console.log('═'.repeat(60));
    
    const health = emailService.checkHealth();
    if (!health.healthy) {
        console.log('\n⚠️  WARNING: Service has configuration issues:');
        health.issues.forEach(issue => console.log(`   - ${issue}`));
    } else {
        console.log('\n✅ Service is healthy and ready');
    }
    console.log('');
});

// ============================================
// GRACEFUL SHUTDOWN
// ============================================
const gracefulShutdown = async (signal) => {
    console.log(`\n📴 ${signal} received. Shutting down gracefully...`);
    
    // Close SMTP Server
    if (smtpServer) {
        smtpServer.stop();
        console.log('   ✓ Local SMTP server closed');
    }

    // Close HTTP server
    server.close(() => {
        console.log('   ✓ HTTP server closed');
    });

    // Close all pooled SMTP connections
    try {
        const stats = emailService.getStats();
        console.log(`   ⏳ Closing ${stats.activePools} pooled connections...`);
        await emailService.close();
        console.log('   ✓ All SMTP connections closed');
        console.log(`\n📊 Final Stats:`);
        console.log(`   Connections created: ${stats.connectionsCreated}`);
        console.log(`   Cache hits:          ${stats.connectionsCached}`);
        console.log(`   Messages sent:       ${stats.messagesPooled}`);
        console.log(`   IP failovers:        ${stats.failovers}`);
    } catch (err) {
        console.error('   ✗ Error closing connections:', err.message);
    }

    console.log('\n👋 Goodbye!\n');
    process.exit(0);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

module.exports = app;
