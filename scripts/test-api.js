#!/usr/bin/env node

/**
 * API Test Script
 * Tests the Direct SMTP email API endpoints
 * 
 * Usage: npm run test-api
 *        node scripts/test-api.js [--send]
 * 
 * Options:
 *   --send    Actually send a test email (requires MAIL_TO in .env)
 */

// Load environment variables (optional for this script)
try {
    process.loadEnvFile();
} catch (error) {
    if (error.code === 'ENOENT') {
        // .env file not found, but not required for this script
        console.log('ℹ️  No .env file found, using defaults or command line arguments');
    } else {
        throw error;
    }
}

const BASE_URL = process.env.EMAIL_API_URL || `http://localhost:${process.env.API_PORT || 3000}`;
const API_KEY = process.env.API_KEY || process.argv.find(arg => arg.startsWith('--key='))?.split('=')[1];
const SEND_EMAIL = process.argv.includes('--send');

// Colors for console output
const c = {
    reset: '\x1b[0m',
    green: '\x1b[32m',
    red: '\x1b[31m',
    yellow: '\x1b[33m',
    blue: '\x1b[34m',
    cyan: '\x1b[36m',
    dim: '\x1b[2m',
};

function log(emoji, message, color = c.reset) {
    console.log(`${color}${emoji} ${message}${c.reset}`);
}

function logResult(name, passed, details = '') {
    const icon = passed ? '✅' : '❌';
    const color = passed ? c.green : c.red;
    console.log(`  ${icon} ${color}${name}${c.reset}${details ? c.dim + ' - ' + details + c.reset : ''}`);
    return passed;
}

async function request(method, path, body = null, auth = true) {
    const headers = {
        'Content-Type': 'application/json',
    };
    
    if (auth && API_KEY) {
        headers['Authorization'] = `Bearer ${API_KEY}`;
    }

    const options = {
        method,
        headers,
    };

    if (body) {
        options.body = JSON.stringify(body);
    }

    const response = await fetch(`${BASE_URL}${path}`, options);
    const data = await response.json().catch(() => null);
    
    return { status: response.status, data };
}

async function runTests() {
    console.log('\n' + '═'.repeat(60));
    log('🧪', 'DIRECT SMTP API TEST SUITE', c.cyan);
    console.log('═'.repeat(60));
    console.log(`${c.dim}  Base URL: ${BASE_URL}${c.reset}`);
    console.log(`${c.dim}  API Key:  ${API_KEY ? API_KEY.slice(0, 10) + '...' : '(not set)'}${c.reset}`);
    console.log('─'.repeat(60));

    let passed = 0;
    let failed = 0;

    // ============================================
    // Test 1: Health Check
    // ============================================
    console.log('\n📋 Health Check Tests');
    
    try {
        const { status, data } = await request('GET', '/health', null, false);
        
        if (logResult('GET /health returns 200 or 503', [200, 503].includes(status))) passed++;
        else failed++;
        
        if (logResult('Response has "healthy" field', data && typeof data.healthy === 'boolean')) passed++;
        else failed++;
        
        if (logResult('Response has "config" object', data && typeof data.config === 'object')) passed++;
        else failed++;
        
        if (data?.healthy) {
            log('💚', 'Server is healthy', c.green);
        } else if (data?.issues) {
            log('⚠️ ', `Issues: ${data.issues.join(', ')}`, c.yellow);
        }
    } catch (err) {
        logResult('Health check endpoint', false, err.message);
        failed += 3;
    }

    // ============================================
    // Test 2: Authentication
    // ============================================
    console.log('\n🔐 Authentication Tests');
    
    try {
        // No auth header
        const { status: noAuthStatus, data: noAuthData } = await request('POST', '/emails', {}, false);
        if (logResult('Rejects request without auth', noAuthStatus === 401)) passed++;
        else failed++;
        
        if (logResult('Returns "missing_api_key" error', noAuthData?.name === 'missing_api_key')) passed++;
        else failed++;

        // Invalid auth
        const invalidHeaders = {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer msk_invalid_key_123'
            },
            body: JSON.stringify({})
        };
        const invalidRes = await fetch(`${BASE_URL}/emails`, invalidHeaders);
        const invalidData = await invalidRes.json();
        
        if (logResult('Rejects invalid API key', invalidRes.status === 403)) passed++;
        else failed++;
        
        if (logResult('Returns "invalid_api_key" error', invalidData?.name === 'invalid_api_key')) passed++;
        else failed++;
        
    } catch (err) {
        logResult('Authentication tests', false, err.message);
        failed += 4;
    }

    // ============================================
    // Test 3: Validation
    // ============================================
    console.log('\n📝 Validation Tests');
    
    if (!API_KEY) {
        log('⚠️ ', 'Skipping validation tests (no API key)', c.yellow);
    } else {
        try {
            // Empty body
            const { status: emptyStatus, data: emptyData } = await request('POST', '/emails', {});
            if (logResult('Rejects empty body', emptyStatus === 422)) passed++;
            else failed++;
            
            // Missing 'to'
            const { status: noToStatus } = await request('POST', '/emails', {
                from: 'test@test.com',
                subject: 'Test',
                html: '<p>Test</p>'
            });
            if (logResult('Rejects missing "to" field', noToStatus === 422)) passed++;
            else failed++;
            
            // Missing content
            const { status: noContentStatus } = await request('POST', '/emails', {
                from: 'test@test.com',
                to: 'recipient@test.com',
                subject: 'Test'
            });
            if (logResult('Rejects missing html/text', noContentStatus === 422)) passed++;
            else failed++;
            
        } catch (err) {
            logResult('Validation tests', false, err.message);
            failed += 3;
        }
    }

    // ============================================
    // Test 4: 404 Handling
    // ============================================
    console.log('\n🔍 Error Handling Tests');
    
    try {
        const { status, data } = await request('GET', '/nonexistent', null, false);
        if (logResult('Returns 404 for unknown routes', status === 404)) passed++;
        else failed++;
        
        if (logResult('404 response has proper format', data?.name === 'not_found')) passed++;
        else failed++;
        
    } catch (err) {
        logResult('404 handling', false, err.message);
        failed += 2;
    }

    // ============================================
    // Test 5: Batch Endpoint
    // ============================================
    console.log('\n📦 Batch Endpoint Tests');
    
    if (!API_KEY) {
        log('⚠️ ', 'Skipping batch tests (no API key)', c.yellow);
    } else {
        try {
            // Non-array body
            const { status: nonArrayStatus } = await request('POST', '/emails/batch', { not: 'array' });
            if (logResult('Rejects non-array body', nonArrayStatus === 422)) passed++;
            else failed++;
            
        } catch (err) {
            logResult('Batch endpoint tests', false, err.message);
            failed++;
        }
    }

    // ============================================
    // Test 6: Actual Email Send (Optional)
    // ============================================
    if (SEND_EMAIL) {
        console.log('\n📧 Email Sending Test');
        
        const testRecipient = process.env.MAIL_TO?.split(',')[0]?.trim();
        
        if (!testRecipient) {
            log('⚠️ ', 'Skipping send test (MAIL_TO not set)', c.yellow);
        } else if (!API_KEY) {
            log('⚠️ ', 'Skipping send test (no API key)', c.yellow);
        } else {
            try {
                log('📤', `Sending test email to ${testRecipient}...`, c.blue);
                
                const { status, data } = await request('POST', '/emails', {
                    from: process.env.MAIL_FROM,
                    to: testRecipient,
                    subject: '🧪 API Test Email - ' + new Date().toISOString(),
                    html: `
                        <div style="font-family: sans-serif; padding: 20px; border: 1px solid #ddd; border-radius: 8px;">
                            <h2>🧪 API Test Successful!</h2>
                            <p>This email was sent via the Direct SMTP API.</p>
                            <ul>
                                <li><b>Timestamp:</b> ${new Date().toISOString()}</li>
                                <li><b>API URL:</b> ${BASE_URL}</li>
                            </ul>
                            <p style="color: #666;"><i>Check email headers for DKIM signature.</i></p>
                        </div>
                    `,
                    text: 'API Test Email - Sent at ' + new Date().toISOString()
                });
                
                if (status === 200 && data?.id) {
                    logResult('Email sent successfully', true, `ID: ${data.id}`);
                    passed++;
                } else {
                    logResult('Email sending', false, data?.message || `Status: ${status}`);
                    failed++;
                }
                
            } catch (err) {
                logResult('Email sending', false, err.message);
                failed++;
            }
        }
    } else {
        console.log(`\n${c.dim}ℹ️  Run with --send flag to test actual email delivery${c.reset}`);
    }

    // ============================================
    // Summary
    // ============================================
    console.log('\n' + '═'.repeat(60));
    log('📊', 'TEST SUMMARY', c.cyan);
    console.log('─'.repeat(60));
    console.log(`  ${c.green}✅ Passed: ${passed}${c.reset}`);
    console.log(`  ${c.red}❌ Failed: ${failed}${c.reset}`);
    console.log('═'.repeat(60) + '\n');

    process.exit(failed > 0 ? 1 : 0);
}

// Check if server is running
async function checkServer() {
    try {
        await fetch(`${BASE_URL}/health`, { method: 'GET' });
        return true;
    } catch {
        return false;
    }
}

async function main() {
    console.log(`\n${c.blue}🔍 Checking if server is running...${c.reset}`);
    
    const serverRunning = await checkServer();
    
    if (!serverRunning) {
        console.log(`\n${c.red}❌ Server is not running at ${BASE_URL}${c.reset}`);
        console.log(`\n${c.yellow}Start the server first with:${c.reset}`);
        console.log(`   npm run server\n`);
        process.exit(1);
    }
    
    await runTests();
}

main().catch(err => {
    console.error(`\n${c.red}Fatal error: ${err.message}${c.reset}\n`);
    process.exit(1);
});
