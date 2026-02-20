/**
 * Email Service Module
 * Core email sending functionality using direct SMTP delivery
 * Features: Connection pooling, rate limiting, transporter caching, IP failover
 * Supports: IPv4 and IPv6 with configurable preference and automatic failover
 */

const nodemailer = require('nodemailer');
const dns = require('dns').promises;
const fs = require('fs');
const net = require('net');
const config = require('./config');
const logger = require('./logger');

// Protocol errors that warrant a retry on a different IP/MX
const RETRYABLE_ERRORS = new Set([
    'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENETUNREACH', 
    'EHOSTUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'ESOCKET',
    'EADDRNOTAVAIL'
]);

// SMTP codes that might be temporary or related to IP reputation
const RETRYABLE_SMTP_CODES = new Set([421, 450, 451, 550]);

class EmailService {
    constructor() {
        this.config = config;
        this.logger = logger;
        
        // Build ordered list of IPs based on preference
        this.ipAddresses = this._buildIpList();
        this.localAddress = this.ipAddresses[0] || null;

        this.privateKey = null;
        this._loadPrivateKey();

        // Transporter cache: "host:ip" -> transporter instance
        this._transporterCache = new Map();
        
        this._stats = {
            connectionsCreated: 0,
            connectionsCached: 0,
            messagesSent: 0,
            failovers: 0,
        };
    }

    _buildIpList() {
        const ips = [];
        const { ipv4, ipv6, ipPreference } = this.config;

        if (ipPreference === 'ipv4') {
            if (ipv4) ips.push(ipv4);
            if (ipv6) ips.push(ipv6);
        } else if (ipPreference === 'ipv6') {
            if (ipv6) ips.push(ipv6);
            if (ipv4) ips.push(ipv4);
        } else {
            // Auto: prefer IPv6 if available, but many residential ISPs have flaky IPv6
            // For sending reputation, IPv6 is often harder to warm up. 
            // Defaulting to IPv4 first if both exist is often safer unless specific config says otherwise.
            // But preserving original 'auto' logic (IPv6 first)
            if (ipv6) ips.push(ipv6);
            if (ipv4) ips.push(ipv4);
        }
        return ips;
    }

    _loadPrivateKey() {
        if (this.config.privateKeyPath && fs.existsSync(this.config.privateKeyPath)) {
            try {
                this.privateKey = fs.readFileSync(this.config.privateKeyPath, 'utf8');
            } catch (err) {
                this.logger.error('Failed to load DKIM private key', err);
            }
        } else {
             this.logger.warn(`DKIM private key not found at ${this.config.privateKeyPath}`);
        }
    }

    /**
     * Resolve MX records for a domain
     * @param {string} domain 
     * @returns {Promise<string[]>} Sorted list of MX exchanges
     */
    async getMxRecords(domain) {
        try {
            const records = await dns.resolveMx(domain);
            return records
                .sort((a, b) => a.priority - b.priority)
                .map(r => r.exchange);
        } catch (err) {
            // If no MX, fallback to A record (RFC 5321) - simplified here to just return empty
            // or handle specific errors.
            if (err.code === 'ENODATA' || err.code === 'ENOTFOUND') {
                return [];
            }
            this.logger.warn(`MX resolution failed for ${domain}: ${err.message}`);
            return [];
        }
    }

    /**
     * Get or create a pooled transporter
     * @param {string} targetHost 
     * @param {string} [localIp] 
     * @param {boolean} [isRelay] 
     */
    getTransporter(targetHost, localIp, isRelay = false) {
        // key includes generic 'system' if no localIp specified
        const cacheKey = `${targetHost}:${localIp || 'system'}`;

        if (this.config.pool.enabled && this._transporterCache.has(cacheKey)) {
            this._stats.connectionsCached++;
            return this._transporterCache.get(cacheKey);
        }

        const transportConfig = {
            host: targetHost,
            port: isRelay ? this.config.smtp.port : 25,
            secure: isRelay ? this.config.smtp.secure : false,
            name: this.config.hostname,
            localAddress: localIp, // undefined lets OS choose
            tls: {
                rejectUnauthorized: this.config.tls.rejectUnauthorized
            }
        };

        if (isRelay && this.config.smtp.user) {
            transportConfig.auth = {
                user: this.config.smtp.user,
                pass: this.config.smtp.pass
            };
        }

        if (this.config.pool.enabled) {
            transportConfig.pool = true;
            Object.assign(transportConfig, this.config.pool);
        }

        if (this.privateKey && !isRelay) {
            transportConfig.dkim = {
                domainName: this.config.domain,
                keySelector: this.config.selector,
                privateKey: this.privateKey
            };
        }

        const transporter = nodemailer.createTransport(transportConfig);

        if (this.config.pool.enabled) {
            this._transporterCache.set(cacheKey, transporter);
            // Cleanup on close/idle if needed, mostly handled by nodemailer's pool
        }

        this._stats.connectionsCreated++;
        return transporter;
    }

    /**
     * Send email to a single recipient
     * Handles MX failover AND IP failover
     */
    async sendToRecipient(emailData, recipient) {
        const domain = recipient.split('@')[1].toLowerCase();
        let mxHosts = [];
        let isRelay = false;

        if (this.config.smtp.host) {
            mxHosts = [this.config.smtp.host];
            isRelay = true;
        } else {
            mxHosts = await this.getMxRecords(domain);
        }

        if (mxHosts.length === 0) {
            return {
                success: false,
                recipient,
                error: { type: 'DNS_ERROR', message: `No MX records for ${domain}` }
            };
        }

        // Prepare mail options
        const mailOptions = { ...emailData, to: recipient };
        // If raw, we use specific format
        if (emailData.raw) {
            delete mailOptions.subject;
            delete mailOptions.html;
            delete mailOptions.text;
            mailOptions.raw = emailData.raw;
            mailOptions.envelope = {
                from: emailData.from,
                to: recipient
            };
        }

        let lastError = null;
        let usedIp = null;
        let usedHost = null;

        // IPS to try: Configured IPs, or [undefined] to let OS route
        const ipsToTry = this.ipAddresses.length > 0 ? this.ipAddresses : [undefined];

        // Strategy: Iterate IPs. If IP fails, try next IP on SAME host.
        // If ALL IPs fail for a host, try NEXT MX host.
        
        // This can be combinatorial. To keep it simple:
        // Try Primary MX + Primary IP
        // Try Primary MX + Secondary IP
        // Try Secondary MX + Primary IP ...
        
        // We'll iterate MX hosts, and for each, iterate IPs until success or all IPs exhausted for that MX.
        
        outerLoop:
        for (const host of mxHosts) {
            for (const ip of ipsToTry) {
                try {
                    const transporter = this.getTransporter(host, ip, isRelay);
                    const info = await transporter.sendMail(mailOptions);
                    
                    this._stats.messagesSent++;
                    return {
                        success: true,
                        recipient,
                        messageId: info.messageId,
                        response: info.response,
                        targetHost: host,
                        usedIp: ip || 'system'
                    };
                } catch (err) {
                    lastError = err;
                    const smtpCode = err.responseCode ? parseInt(err.responseCode) : 0;
                    
                    const isRetryable = RETRYABLE_ERRORS.has(err.code) || RETRYABLE_SMTP_CODES.has(smtpCode);
                    
                    if (isRetryable) {
                        this.logger.warn(`Send failed to ${host} via ${ip || 'system'}: ${err.message}. Retrying...`);
                        this._stats.failovers++;
                        continue; // Try next IP
                    } else {
                        // Fatal error (e.g. 550 User Unknown), don't retry other IPs/hosts for THIS recipient
                        break outerLoop; 
                    }
                }
            }
        }

        return {
            success: false,
            recipient,
            error: {
                type: lastError?.code || 'SEND_FAILED',
                message: lastError?.message || 'Unknown error',
                response: lastError?.response
            }
        };
    }


    /**
     * Unified Verify Email
     * Syntax -> DNS (MX) -> SMTP Handshake
     */
    async verifyEmail(email) {
        const result = {
            email,
            isValid: false,
            checks: { syntax: false, domain: false, smtp: false },
            details: []
        };

        // 1. Syntax
        // Nodemailer doesn't expose strict validator easily, using regex
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email)) {
             result.details.push('Invalid syntax');
             return result;
        }
        result.checks.syntax = true;

        const [localPart, domain] = email.split('@');

        // 2. DNS
        const mxRecords = await this.getMxRecords(domain);
        if (mxRecords.length === 0) {
            result.details.push('No MX records found');
            return result;
        }
        result.checks.domain = true;

        // 3. SMTP Handshake
        // Try MX records in order until one connects or gives a definitive answer
        let smtpStatus = null; // null=unknown, true=exists, false=does_not_exist
        
        for (const mx of mxRecords) {
            if (smtpStatus !== null) break;
            
            try {
                const check = await this._performSmtpCheck(mx, email);
                if (check.connected) {
                    smtpStatus = check.exists;
                    if (!check.exists) {
                        result.details.push(`SMTP rejected: ${check.response}`);
                    }
                }
            } catch (err) {
                // Connection failed to this MX, try next
                this.logger.debug(`Verify connect failed to ${mx}: ${err.message}`);
            }
        }

        if (smtpStatus === null) {
            result.details.push('Could not connect to any mail server to verify');
            // We consider it "universally invalid" only if we can't find MX. 
            // If we have MX but can't connect, it sends "false" for SMTP check but isValid depends on strictness.
            // Requirement was "verify if able to receive". If we can't connect, we can't guarantee receiving.
            result.checks.smtp = false; 
        } else {
            result.checks.smtp = smtpStatus;
        }

        result.isValid = result.checks.syntax && result.checks.domain && result.checks.smtp;
        return result;
    }

    /**
     * Connect and RCPT TO check
     */
    _performSmtpCheck(host, email) {
        return new Promise((resolve) => {
            const socket = net.createConnection(25, host);
            let response = '';
            let step = 0; // 0=HELO, 1=MAIL FROM, 2=RCPT TO
            let connected = false;

            socket.setTimeout(5000, () => {
                socket.destroy();
                resolve({ connected: false });
            });

            socket.on('error', () => {
                socket.destroy();
                resolve({ connected: false });
            });

            socket.on('data', (data) => {
                response += data.toString();
                if (!response.includes('\n')) return;

                const lines = response.split('\n');
                response = lines.pop(); // keep partial line buffer

                for (const line of lines) {
                    if (line.trim().length < 3) continue;
                    const code = parseInt(line.substring(0, 3));
                    if (line.substring(3, 4) === '-') continue; // multiline

                    this.logger.debug(`[SMTP] Line: "${line.trim()}" Code: ${code} Step: ${step}`);

                    if (code >= 400) {
                        // Error
                        socket.end();
                        this.logger.debug(`[SMTP] Error code detected: ${code}`);
                        resolve({ connected: true, exists: false, response: line.trim() });
                        return;
                    }

                    if (step === 0 && code === 220) {
                        socket.write(`EHLO ${this.config.hostname}\r\n`);
                    } else if (step === 0 && code === 250) {
                        step = 1;
                        socket.write(`MAIL FROM:<verify@${this.config.hostname}>\r\n`);
                    } else if (step === 1 && code === 250) {
                        step = 2;
                        socket.write(`RCPT TO:<${email}>\r\n`);
                    } else if (step === 2 && (code === 250 || code === 251)) {
                         // Success!
                         socket.end();
                         resolve({ connected: true, exists: true, response: line.trim() });
                         return;
                    }
                }
            });
        });
    }

    /**
     * Public Send Method
     * Supports concurrent batches
     */
    async send(payload) {
        if (!payload.to) throw new Error('Missing "to"');

        // Normalize recipients
        const recipients = Array.isArray(payload.to) ? payload.to : [payload.to.trim()];
        const emailData = {
            ...payload,
            from: payload.from || this.config.defaultFrom
        };

        // If batch is large, process in chunks to avoid overwhelming local resources
        // or triggering rate limits too fast (spamming connections)
        const BATCH_SIZE = 5;
        const results = [];
        
        for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
            const chunk = recipients.slice(i, i + BATCH_SIZE);
            const promises = chunk.map(r => this.sendToRecipient(payload, r));
            const chunkResults = await Promise.all(promises);
            results.push(...chunkResults);
        }

        const successCount = results.filter(r => r.success).length;
        return {
            success: successCount === results.length,
            results,
            summary: {
                total: results.length,
                successful: successCount,
                failed: results.length - successCount
            }
        };
    }
    
    // Relay helper (called by SMTPServer)
    async sendRaw(envelope, rawBuffer) {
        return this.send({
            raw: rawBuffer,
            from: envelope.mailFrom,
            to: envelope.rcptTo
        });
    }

    async close() {
        for (const transporter of this._transporterCache.values()) {
            transporter.close();
        }
        this._transporterCache.clear();
    }
    
    checkHealth() {
        return {
            healthy: !!this.config.domain,
            config: this.config
        };
    }

    getStats() {
        return { ...this._stats, activePools: this._transporterCache.size };
    }
}

module.exports = EmailService;

