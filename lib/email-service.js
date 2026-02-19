/**
 * Email Service Module
 * Core email sending functionality using direct SMTP delivery
 * Features: Connection pooling, rate limiting, transporter caching, IP failover
 * Supports: IPv4 and IPv6 with configurable preference and automatic failover
 */

const nodemailer = require('nodemailer');
const dns = require('dns').promises;
const fs = require('fs');
const path = require('path');
const net = require('net'); // Required for SMTP verification


// Network and Policy error codes that should trigger IP failover
// Includes standard network errors AND SMTP codes that suggest IP blocking/throttling
const RETRYABLE_ERRORS = [
    // Network errors
    'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENETUNREACH', 
    'EHOSTUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'ESOCKET',
    // SMTP specific errors often related to IP reputation/auth
    'EAUTH',     // Authentication failure (less likely to be fixed by IP switch, but possible if IP-based)
    'EREJECTED'  // General rejection
];

// SMTP Response codes that specifically suggest IP-related issues
// 421: Service not available (often rate limiting)
// 450: Requested mail action not taken: mailbox unavailable (sometimes greylisting)
// 451: Requested action aborted: local error in processing (can be anti-spam)
// 550: Requested action not taken: mailbox unavailable (often blocked IP/policy rejection)
// SMTP Response codes that specifically suggest IP-related issues
// 421: Service not available (often rate limiting)
// 450: Requested mail action not taken: mailbox unavailable (sometimes greylisting)
// 451: Requested action aborted: local error in processing (can be anti-spam)
// 550: Requested action not taken: mailbox unavailable (often blocked IP/policy rejection)
const FAILOVER_SMTP_CODES = [421, 450, 451, 550];

// Common Disposable Email Domains (Short list, in production use a larger list or external service)
const DISPOSABLE_DOMAINS = new Set([
    'mailinator.com', 'yopmail.com', 'temp-mail.org', 'guerrillamail.com', '10minutemail.com',
    'trashmail.com', 'getairmail.com', 'sharklasers.com', 'tempmail.com', 'throwawaymail.com',
    'maildrop.cc', 'dispostable.com', 'fake-email.com' // Add more as needed
]);

// Common Free Email Providers (for B2B/Business logic)
const FREE_PROVIDERS = new Set([
    'gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'live.com', 'msn.com',
    'icloud.com', 'me.com', 'aol.com', 'protonmail.com', 'zoho.com', 'yandex.com',
    'mail.com', 'gmx.com'
]);

// Role-based account regex (standard roles that are usually not personal)
const ROLE_ACCOUNT_REGEX = /^(admin|support|billing|sales|info|contact|help|webmaster|hostmaster|postmaster|abuse|noreply|no-reply|marketing|jobs|careers|office|enquiries|reception|hr|humanresources|it|tech|legal|media|press|media|accounting|finance|audit|compliance|legal|privacy|security|sysadmin)@/i;


class EmailService {
    constructor(config = {}) {
        this.config = {
            // Network configuration (at least one IP required)
            ipv4: config.ipv4 || process.env.MAIL_IPV4 || null,
            ipv6: config.ipv6 || process.env.MAIL_IPV6 || null,
            // IP preference: 'ipv4', 'ipv6', or 'auto' (auto = ipv6 preferred)
            ipPreference: (config.ipPreference || process.env.MAIL_IP_PREFERENCE || 'auto').toLowerCase(),
            // Domain configuration
            domain: config.domain || process.env.MAIL_DOMAIN,
            hostname: config.hostname || process.env.MAIL_HOSTNAME || (config.domain || process.env.MAIL_DOMAIN),
            selector: config.selector || process.env.DKIM_SELECTOR,
            defaultFrom: config.defaultFrom || process.env.MAIL_FROM,
            // Key paths - check keys/ folder first, then root
            privateKeyPath: config.privateKeyPath || this._findKeyPath('private.pem'),
            // Connection pool settings (config > env > defaults)
            pool: {
                enabled: config.poolEnabled !== undefined 
                    ? config.poolEnabled 
                    : (process.env.POOL_ENABLED !== 'false'),  // Enabled by default
                maxConnections: config.maxConnections || parseInt(process.env.POOL_MAX_CONNECTIONS) || 5,
                maxMessages: config.maxMessages || parseInt(process.env.POOL_MAX_MESSAGES) || 100,
                rateDelta: config.rateDelta || parseInt(process.env.POOL_RATE_DELTA) || 1000,
                rateLimit: config.rateLimit || parseInt(process.env.POOL_RATE_LIMIT) || 10,
                idleTimeout: config.idleTimeout || parseInt(process.env.POOL_IDLE_TIMEOUT) || 30000,
            },
            // TLS configuration
            tls: {
                rejectUnauthorized: config.tls?.rejectUnauthorized !== undefined
                    ? config.tls.rejectUnauthorized
                    : (process.env.SMTP_TLS_REJECT_UNAUTHORIZED === 'true')
            },
            // SMTP Relay Configuration
            smtp: {
                host: config.smtpHost || process.env.SMTP_HOST || null,
                port: parseInt(config.smtpPort || process.env.SMTP_PORT) || 587,
                user: config.smtpUser || process.env.SMTP_USER || null,
                pass: config.smtpPass || process.env.SMTP_PASS || null,
                secure: (config.smtpSecure || process.env.SMTP_SECURE) === 'true'
            }
        };

        // Build ordered list of IPs based on preference (for failover)
        this.ipAddresses = this._buildIpList();
        
        // Primary IP for outgoing connections
        this.localAddress = this.ipAddresses[0] || null;

        this.privateKey = null;
        this._loadPrivateKey();

        // Transporter cache - keyed by "host:ip" for failover support
        this._transporterCache = new Map();
        
        // Track connection stats
        this._stats = {
            connectionsCached: 0,
            connectionsCreated: 0,
            messagesPooled: 0,
            failovers: 0,
        };
    }

    /**
     * Build ordered list of IP addresses based on preference
     * @returns {string[]}
     */
    _buildIpList() {
        const ips = [];
        const pref = this.config.ipPreference;

        if (pref === 'ipv4') {
            if (this.config.ipv4) ips.push(this.config.ipv4);
            if (this.config.ipv6) ips.push(this.config.ipv6);
        } else if (pref === 'ipv6') {
            if (this.config.ipv6) ips.push(this.config.ipv6);
            if (this.config.ipv4) ips.push(this.config.ipv4);
        } else {
            // 'auto' - prefer IPv6
            if (this.config.ipv6) ips.push(this.config.ipv6);
            if (this.config.ipv4) ips.push(this.config.ipv4);
        }

        return ips;
    }

    /**
     * Find the private key path (checks keys/ folder first, then root)
     * @param {string} filename 
     * @returns {string}
     */
    _findKeyPath(filename) {
        const keysPath = path.join(process.cwd(), 'keys', filename);
        const rootPath = path.join(process.cwd(), filename);
        
        if (fs.existsSync(keysPath)) return keysPath;
        if (fs.existsSync(rootPath)) return rootPath;
        return keysPath; // Default to keys/ folder
    }

    _loadPrivateKey() {
        if (fs.existsSync(this.config.privateKeyPath)) {
            this.privateKey = fs.readFileSync(this.config.privateKeyPath, 'utf8');
        }
    }

    /**
     * Resolve MX record for a domain
     * @param {string} domain 
     * @returns {Promise<string|null>}
     */
    async getMxRecord(domain) {
        try {
            const records = await dns.resolveMx(domain);
            records.sort((a, b) => a.priority - b.priority);
            return records[0].exchange;
        } catch (err) {
            console.error(`Could not resolve MX for ${domain}`, err.message);
            return null;
        }
    }

    /**
     * Parse email address to extract name and email
     * Handles formats like: "Name <email@domain.com>" or "email@domain.com"
     * @param {string|object} input 
     * @returns {object}
     */
    parseEmailAddress(input) {
        if (typeof input === 'object' && input.email) {
            return {
                name: input.name || null,
                email: input.email,
                formatted: input.name ? `"${input.name}" <${input.email}>` : input.email
            };
        }

        if (typeof input === 'string') {
            const match = input.match(/^"?([^"<]*)"?\s*<([^>]+)>$/);
            if (match) {
                return {
                    name: match[1].trim() || null,
                    email: match[2].trim(),
                    formatted: input
                };
            }
            return {
                name: null,
                email: input.trim(),
                formatted: input.trim()
            };
        }

        return null;
    }

    /**
     * Normalize recipients to array format
     * @param {string|string[]|undefined} recipients 
     * @returns {string[]}
     */
    normalizeRecipients(recipients) {
        if (!recipients) return [];
        if (Array.isArray(recipients)) return recipients;
        return recipients.split(',').map(e => e.trim()).filter(e => e.length > 0);
    }

    /**
     * Get or create a pooled transporter for a specific MX host and IP
     * Transporters are cached by host:ip for failover support
     * @param {string} targetHost 
     * @param {string} [localIp] - Optional IP to use (defaults to primary)
     * @returns {object}
     */
    // ... (keep creating other methods same until getTransporter) ...

    /**
     * Get or create a pooled transporter for a specific MX host and IP
     * Transporters are cached by host:ip for failover support
     * @param {string} targetHost 
     * @param {string} [localIp] - Optional IP to use (defaults to primary)
     * @param {boolean} [isRelay] - Whether this is a relay connection (uses configured port/auth)
     * @returns {object}
     */
    getTransporter(targetHost, localIp = undefined, isRelay = false) {
        // Determine which IP to bind to:
        // - localIp provided (string): use it
        // - localIp is false: do not bind (use system default)
        // - localIp undefined/null: use this.localAddress (primary IP)
        let ipToUse;
        if (localIp === false) {
            ipToUse = undefined;
        } else if (localIp) {
            ipToUse = localIp;
        } else {
            ipToUse = this.localAddress;
        }

        const cacheKey = `${targetHost}:${ipToUse || 'system'}`;
        const poolEnabled = this.config.pool.enabled;

        // Check if we have a cached transporter for this host+ip combo (only if pooling enabled)
        if (poolEnabled && this._transporterCache.has(cacheKey)) {
            this._stats.connectionsCached++;
            return this._transporterCache.get(cacheKey);
        }

        // Create transporter config
        const poolConfig = this.config.pool;
        const transportConfig = {
            host: targetHost,
            port: isRelay ? this.config.smtp.port : 25,
            secure: isRelay ? this.config.smtp.secure : false,
            name: this.config.hostname, // Use configured hostname (matches PTR) for HELO
            localAddress: ipToUse,
            tls: {
                rejectUnauthorized: this.config.tls?.rejectUnauthorized !== undefined 
                    ? this.config.tls.rejectUnauthorized 
                    : false
            },
        };

        // Add Relay Authentication if configured
        if (isRelay && this.config.smtp.user) {
            transportConfig.auth = {
                user: this.config.smtp.user,
                pass: this.config.smtp.pass
            };
        }

        // Add pooling settings only if enabled
        if (poolEnabled) {
            transportConfig.pool = true;
            transportConfig.maxConnections = poolConfig.maxConnections;
            transportConfig.maxMessages = poolConfig.maxMessages;
            transportConfig.rateDelta = poolConfig.rateDelta;
            transportConfig.rateLimit = poolConfig.rateLimit;
        }

        // Add DKIM if private key exists
        if (this.privateKey) {
            transportConfig.dkim = {
                domainName: this.config.domain,
                keySelector: this.config.selector,
                privateKey: this.privateKey,
            };
        }

        const transporter = nodemailer.createTransport(transportConfig);

        // Only cache if pooling is enabled
        if (poolEnabled) {
            transporter.on('idle', () => {
                // Pool is idle, connections will be recycled automatically
            });

            this._transporterCache.set(cacheKey, transporter);
        }
        
        this._stats.connectionsCreated++;

        return transporter;
    }

    /**
     * Close all pooled connections gracefully
     * Call this when shutting down the service
     * @returns {Promise<void>}
     */
    async close() {
        const closePromises = [];
        
        for (const [host, transporter] of this._transporterCache) {
            closePromises.push(
                new Promise((resolve) => {
                    transporter.close();
                    resolve(host);
                })
            );
        }

        await Promise.all(closePromises);
        this._transporterCache.clear();
    }

    /**
     * Get connection pool statistics
     * @returns {object}
     */
    getStats() {
        const stats = { ...this._stats };
        stats.activePools = this._transporterCache.size;
        stats.pooledHosts = Array.from(this._transporterCache.keys());
        return stats;
    }

    /**
     * Send email to a single recipient with IP failover support
     * @param {object} emailData 
     * @param {string} recipient 
     * @returns {Promise<object>}
     */
    async sendToRecipient(emailData, recipient) {
        const recipientDomain = recipient.split('@')[1];
        
        let targetHost;
        let isRelay = false;

        // Use SMTP Relay if configured, otherwise resolve MX
        if (this.config.smtp.host) {
            targetHost = this.config.smtp.host;
            isRelay = true;
        } else {
            targetHost = await this.getMxRecord(recipientDomain);
        }

        if (!targetHost) {
            return {
                success: false,
                recipient,
                error: {
                    type: 'MX_RESOLUTION_FAILED',
                    message: `No mail server found for ${recipientDomain}`
                }
            };
        }

        // Build mail options once
        let mailOptions;

        if (emailData.raw) {
            // Raw email mode (for SMTP relay)
            mailOptions = {
                envelope: {
                    from: emailData.from,
                    to: recipient
                },
                raw: emailData.raw
            };
        } else {
            // Standard object mode
            mailOptions = {
                from: emailData.from,
                to: recipient,
                subject: emailData.subject,
            };

            // Add optional fields
            if (emailData.html) mailOptions.html = emailData.html;
            if (emailData.text) mailOptions.text = emailData.text;
            if (emailData.cc) mailOptions.cc = emailData.cc;
            if (emailData.bcc) mailOptions.bcc = emailData.bcc;
            if (emailData.replyTo) mailOptions.replyTo = emailData.replyTo;
            if (emailData.headers) mailOptions.headers = emailData.headers;
            if (emailData.attachments) mailOptions.attachments = emailData.attachments;
            if (emailData.list) mailOptions.list = emailData.list; // Support for list headers (unsubscribe)
        }

        // Try each IP in order (primary first, then fallback)
        let lastError = null;
        let usedIp = null;

        // If no IPs configured, use system default (one attempt)
        const ipsToTry = this.ipAddresses.length > 0 ? this.ipAddresses : [undefined];

        for (let i = 0; i < ipsToTry.length; i++) {
            const ip = ipsToTry[i];
            usedIp = ip;

            try {
                const transporter = this.getTransporter(targetHost, ip, isRelay);
                this._stats.messagesPooled++;

                const info = await transporter.sendMail(mailOptions);

                return {
                    success: true,
                    recipient,
                    messageId: info.messageId,
                    response: info.response,
                    targetHost,
                    usedIp,
                    failedOver: i > 0,
                };

            } catch (error) {
                lastError = error;

                // Determine if we should failover
                // 1. Network errors (timeout, connection refused)
                const isNetworkError = RETRYABLE_ERRORS.includes(error.code);
                
                // 2. SMTP Policy errors (blocked IP, rate limit, etc.)
                // error.responseCode is often available from nodemailer
                const smtpCode = error.responseCode ? parseInt(error.responseCode) : 0;
                const isSmtpPolicyError = FAILOVER_SMTP_CODES.includes(smtpCode);

                const hasMoreIps = i < ipsToTry.length - 1;

                if ((isNetworkError || isSmtpPolicyError) && hasMoreIps) {
                    // Log failover attempt and try next IP
                    console.log(`[Failover] ${ip} failed. Error: ${error.code || smtpCode}. Msg: ${error.message}. Switching IP...`);
                    this._stats.failovers++;
                    continue; // Try next IP
                }

                // Special handling for EADDRNOTAVAIL (bind error)
                // If binding to the specific IP fails, try letting the OS route it (system default)
                if (error.code === 'EADDRNOTAVAIL' && usedIp) {
                    console.log(`[Failover] Bind to ${usedIp} failed (EADDRNOTAVAIL). Retrying with system default route...`);
                    
                    try {
                        const fallbackTransporter = this.getTransporter(targetHost, false, isRelay); // false = system default
                        this._stats.messagesPooled++; // Count as pooled message? Strictly it's a new connection usually.

                        const info = await fallbackTransporter.sendMail(mailOptions);
                        
                        this._stats.failovers++;
                        return {
                            success: true,
                            recipient,
                            messageId: info.messageId,
                            response: info.response,
                            targetHost,
                            usedIp: 'system_default',
                            failedOver: true,
                        };
                    } catch (fbError) {
                        console.log(`[Failover] System default route also failed: ${fbError.message}`);
                        lastError = fbError; // Update last error
                    }
                }

                // If it's a permanent error (like 5xx that isn't in our retry list), 
                // or we have no more IPs, stop trying.
                break;
            }
        }

        // All IPs failed
        return {
            success: false,
            recipient,
            error: {
                type: lastError?.code || 'SEND_FAILED',
                message: lastError?.message || 'Unknown error',
                response: lastError?.response
            },
            targetHost,
            usedIp,
            triedIps: this.ipAddresses,
        };
    }

    /**
     * Verify if an email address exists and is valid
     * Levels: syntax -> domain (MX) -> smtp (mailbox existence)
     * @param {string} email 
     * @returns {Promise<object>}
     */
    async verifyEmail(email) {
        const result = {
            email,
            isValid: false,
            checks: {
                syntax: false,
                domain: false,
                mailbox: false,
                isDisposable: false,
                isRoleAccount: false,
                isFreeProvider: false
            },
            details: []
        };

        // 1. Syntax Check
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email)) {
            result.details.push('Invalid email syntax');
            return result;
        }
        result.checks.syntax = true;

        const urlParts = email.split('@');
        const localPart = urlParts[0];
        const domain = urlParts[1].toLowerCase(); // Normalize domain

        // 2. Static Checks (Disposable, Role, Free)
        if (DISPOSABLE_DOMAINS.has(domain)) {
            result.checks.isDisposable = true;
            result.details.push('Disposable email domain detected');
        }

        if (FREE_PROVIDERS.has(domain)) {
            result.checks.isFreeProvider = true;
        }

        if (ROLE_ACCOUNT_REGEX.test(email)) {
            result.checks.isRoleAccount = true;
            result.details.push('Role-based account detected');
        }

        // 3. Domain MX Check
        let mxHost;
        try {
            mxHost = await this.getMxRecord(domain);
            if (!mxHost) {
                result.details.push(`No MX records found for domain ${domain}`);
                return result;
            }
            result.checks.domain = true;
        } catch (err) {
            result.details.push(`DNS lookup failed: ${err.message}`);
            return result;
        }

        // 4. SMTP Mailbox Check (Deep Verification)
        // Skip for known disposable domains to save time, unless forced (optional logic)
        try {
            const mailboxResult = await this._verifySmtpMailbox(mxHost, email);
            result.checks.mailbox = mailboxResult.exists;
            if (!mailboxResult.exists) {
                result.details.push(`Mailbox does not exist: ${mailboxResult.response}`);
            }
        } catch (err) {
            // Some servers block verification or have strict policies
            // We mark domain as valid but mailbox as unknown/unverified instead of false
            result.checks.mailbox = null; // null means "could not verify" (greylisting, timeout, etc)
            result.details.push(`SMTP verification failed: ${err.message}`);
        }

        // Final validity decision:
        // - Syntax must be true
        // - Domain must be true
        // - Mailbox must be true OR null (unknown). If explicitly false, then invalid.
        // - We do NOT automatically fail disposable or role accounts, we just flag them. User logic decides.
        result.isValid = result.checks.syntax && result.checks.domain && (result.checks.mailbox !== false);
        
        return result;
    }

    /**
     * Connect to SMTP server and check if mailbox exists (RCPT TO)
     * Handles multi-line SMTP responses.
     * @param {string} host 
     * @param {string} email 
     * @returns {Promise<{exists: boolean, response: string}>}
     */
    _verifySmtpMailbox(host, email) {
        return new Promise((resolve, reject) => {
            const socket = net.createConnection(25, host);
            let step = 0;
            let buffer = '';

            // Timeout after 5 seconds
            socket.setTimeout(5000, () => {
                socket.destroy();
                resolve({ exists: null, response: 'Connection timed out' }); // Resolve as unknown rather than reject
            });

            socket.on('error', (err) => {
                socket.destroy();
                resolve({ exists: null, response: err.message }); // Resolve as unknown
            });

            socket.on('data', (data) => {
                buffer += data.toString();

                // Process complete lines only
                let lineEnd;
                while ((lineEnd = buffer.indexOf('\n')) !== -1) {
                    const line = buffer.substring(0, lineEnd).trim();
                    buffer = buffer.substring(lineEnd + 1);

                    // Check for multi-line response (e.g., "250-Option")
                    // We only act on the final line (e.g., "250 Option" or "250 OK")
                    if (line.length < 4 || line[3] === '-') {
                        continue;
                    }

                    const code = parseInt(line.substring(0, 3));
                    
                    try {
                        if (step === 0 && code === 220) {
                            // Connected -> Send EHLO
                            socket.write(`EHLO ${this.config.hostname}\r\n`);
                            step++;
                        } else if (step === 1 && code === 250) {
                            // EHLO accepted -> Send MAIL FROM
                            const from = this.config.defaultFrom || `verify@${this.config.hostname}`;
                            socket.write(`MAIL FROM:<${from}>\r\n`);
                            step++;
                        } else if (step === 2 && code === 250) {
                            // MAIL FROM accepted -> Send RCPT TO (The actual check)
                            socket.write(`RCPT TO:<${email}>\r\n`);
                            step++;
                        } else if (step === 3) {
                            // RCPT TO response
                            socket.write('QUIT\r\n');
                            socket.end();
                            
                            // 250 or 251 means user exists/will relay
                            if (code === 250 || code === 251) {
                                resolve({ exists: true, response: line });
                            } else {
                                resolve({ exists: false, response: line });
                            }
                        } else {
                            // Unexpected code or error code
                            socket.destroy();
                            // If we get an error code at any step (e.g. 550 at MAIL FROM), fail
                            resolve({ exists: false, response: line });
                        }
                    } catch (err) {
                        socket.destroy();
                        resolve({ exists: null, response: err.message });
                    }
                }
            });
        });
    }

    /**
     * Send email - Resend API compatible method
     * @param {object} payload - Resend-compatible email payload
     * @returns {Promise<object>}
     */
    async send(payload) {
        // ... (keep existing implementation) ...
        // Validate required fields
        if (!payload.to) {
            throw new Error('Missing required field: to');
        }
        if (!payload.subject) {
            throw new Error('Missing required field: subject');
        }
        if (!payload.html && !payload.text) {
            throw new Error('Missing required field: html or text');
        }

        // Parse 'from' field
        const fromAddress = payload.from 
            ? this.parseEmailAddress(payload.from)
            : { formatted: this.config.defaultFrom };

        if (!fromAddress || !fromAddress.formatted) {
            throw new Error('Missing required field: from');
        }

        // Normalize all recipient fields
        const toRecipients = this.normalizeRecipients(payload.to);
        const ccRecipients = this.normalizeRecipients(payload.cc);
        const bccRecipients = this.normalizeRecipients(payload.bcc);
        const replyToAddresses = this.normalizeRecipients(payload.reply_to || payload.replyTo);

        if (toRecipients.length === 0) {
            throw new Error('No valid recipients in "to" field');
        }

        // Check recipient limit (Resend allows max 50)
        const totalRecipients = toRecipients.length + ccRecipients.length + bccRecipients.length;
        if (totalRecipients > 50) {
            throw new Error('Maximum of 50 recipients allowed');
        }

        // Prepare email data
        const emailData = {
            from: fromAddress.formatted,
            subject: payload.subject,
            html: payload.html,
            text: payload.text,
            cc: ccRecipients.length > 0 ? ccRecipients : undefined,
            bcc: bccRecipients.length > 0 ? bccRecipients : undefined,
            replyTo: replyToAddresses.length > 0 ? replyToAddresses : undefined,
            headers: payload.headers || {},
            attachments: this._processAttachments(payload.attachments),
        };

        // Handle List-Unsubscribe (Google Requirement for Bulk Senders)
        // Ensure One-Click Unsubscribe headers are present if provided in payload headers
        // or map from Resend-style fields if needed in future
        if (payload.headers && payload.headers['List-Unsubscribe']) {
             // Ensure List-Unsubscribe-Post is present for One-Click if not already
             if (!payload.headers['List-Unsubscribe-Post'] && payload.headers['List-Unsubscribe'].includes('<http')) {
                 emailData.headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
             }
        }

        // Send to all 'to' recipients (and cc/bcc are included in mail options)
        const results = [];
        for (const recipient of toRecipients) {
            const result = await this.sendToRecipient(emailData, recipient);
            results.push(result);

            // Small delay between sends to be polite
            if (toRecipients.indexOf(recipient) < toRecipients.length - 1) {
                await new Promise(resolve => setTimeout(resolve, 500));
            }
        }

        const successful = results.filter(r => r.success);
        const failed = results.filter(r => !r.success);

        return {
            success: failed.length === 0,
            id: successful.length > 0 ? successful[0].messageId : null,
            results,
            summary: {
                total: results.length,
                successful: successful.length,
                failed: failed.length
            }
        };
    }

    /**
     * Process attachments to nodemailer format
     * @param {Array} attachments 
     * @returns {Array|undefined}
     */
    _processAttachments(attachments) {
        if (!attachments || attachments.length === 0) return undefined;

        return attachments.map(att => {
            // Resend format: { filename, content } or { path }
            if (att.content) {
                // Base64 or buffer content
                return {
                    filename: att.filename,
                    content: Buffer.isBuffer(att.content) 
                        ? att.content 
                        : Buffer.from(att.content, 'base64'),
                    contentType: att.content_type || att.contentType
                };
            } else if (att.path) {
                return {
                    filename: att.filename || path.basename(att.path),
                    path: att.path
                };
            }
            return att;
        });
    }

    /**
     * Send raw email via relay (envelope + buffer)
     * @param {object} envelope - { mailFrom, rcptTo }
     * @param {Buffer} rawBuffer 
     */
    async sendRaw(envelope, rawBuffer) {
        if (!envelope?.mailFrom || !envelope?.rcptTo || envelope.rcptTo.length === 0) {
            throw new Error('Invalid envelope');
        }

        const results = [];
        const emailData = {
            raw: rawBuffer,
            from: envelope.mailFrom
        };

        for (const recipient of envelope.rcptTo) {
            const result = await this.sendToRecipient(emailData, recipient.address || recipient); // smtp-server might give object or string
            results.push(result);
            
            // Small delay between sends to be polite
            if (envelope.rcptTo.indexOf(recipient) < envelope.rcptTo.length - 1) {
                await new Promise(resolve => setTimeout(resolve, 500));
            }
        }

        const successful = results.filter(r => r.success);
        const failed = results.filter(r => !r.success);

        return {
            success: failed.length === 0,
            id: successful.length > 0 ? successful[0].messageId : null,
            results,
            summary: {
                total: results.length,
                successful: successful.length,
                failed: failed.length
            }
        };
    }

    /**
     * Check if the service is properly configured
     * @returns {object}
     */
    checkHealth() {
        const issues = [];
        const isRelay = !!this.config.smtp.host;

        // If no IPs are configured, we default to OS routing
        // This is valid, so we don't flag it as an issue.
        
        // If relaying, we need host/user/pass
        if (isRelay) {
            if (!this.config.smtp.user) issues.push('SMTP_USER required for relay');
            if (!this.config.smtp.pass) issues.push('SMTP_PASS required for relay');
        } else {
             // Direct send requirements
             if (!this.config.domain) issues.push('MAIL_DOMAIN not configured');
             if (!this.config.selector) issues.push('DKIM_SELECTOR not configured');
             if (!this.privateKey) issues.push('DKIM private key not found (check keys/private.pem)');
        }

        return {
            healthy: issues.length === 0,
            issues,
            mode: isRelay ? 'RELAY' : 'DIRECT',
            config: {
                domain: this.config.domain,
                hostname: this.config.hostname,
                selector: this.config.selector,
                hasDkim: !!this.privateKey,
                smtpHost: this.config.smtp.host
            },
            network: {
                ipv4: this.config.ipv4 || null,
                ipv6: this.config.ipv6 || null,
                preference: this.config.ipPreference,
                primaryIp: this.localAddress || 'none',
                failoverEnabled: this.ipAddresses.length > 1,
                ipOrder: this.ipAddresses,
            },
            pool: {
                enabled: this.config.pool.enabled,
                maxConnections: this.config.pool.maxConnections,
                maxMessages: this.config.pool.maxMessages,
                rateLimit: `${this.config.pool.rateLimit} msgs/${this.config.pool.rateDelta}ms`,
                activePools: this._transporterCache.size,
            },
            stats: this.getStats()
        };
    }
}

module.exports = EmailService;
