const { SMTPServer } = require('smtp-server');
const fs = require('fs');

class LocalSMTPServer {
    /**
     * @param {import('./email-service')} emailService
     * @param {object} options
     */
    constructor(emailService, options = {}) {
        this.emailService = emailService;
        this.port = parseInt(process.env.INCOMING_SMTP_PORT) || 2525;
        
        // Auth credentials
        this.validUser = process.env.INCOMING_SMTP_USER || 'api';
        this.validPass = process.env.INCOMING_SMTP_PASS || process.env.API_KEY;

        // TLS Configuration
        let tlsOptions = {};
        const keyPath = process.env.SSL_KEY_PATH || 'keys/key.pem';
        const certPath = process.env.SSL_CERT_PATH || 'keys/cert.pem';

        if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
            tlsOptions.key = fs.readFileSync(keyPath);
            tlsOptions.cert = fs.readFileSync(certPath);
        }

        this.server = new SMTPServer({
            // TLS
            secure: false, // Start with plain/STARTTLS
            key: tlsOptions.key,
            cert: tlsOptions.cert,
            
            // Identification
            name: process.env.MAIL_HOSTNAME || 'localhost',
            banner: 'Direct SMTP Relay Service',
            
            // Limits
            size: 10 * 1024 * 1024, // 10MB
            
            // Auth
            onAuth: (auth, session, callback) => {
                // Determine expected credentials
                const expectedUser = process.env.INCOMING_SMTP_USER || 'api';
                const expectedPass = process.env.INCOMING_SMTP_PASS || process.env.API_KEY;

                if (auth.username === expectedUser && auth.password === expectedPass) {
                    return callback(null, { user: auth.username });
                }
                return callback(new Error('Invalid username or password'));
            },

            // Handling Messages
            onData: (stream, session, callback) => {
                const chunks = [];
                stream.on('data', chunk => chunks.push(chunk));
                stream.on('end', async () => {
                    const buffer = Buffer.concat(chunks);
                    try {
                        const envelope = {
                            mailFrom: session.envelope.mailFrom.address,
                            rcptTo: session.envelope.rcptTo.map(r => r.address)
                        };

                        console.log(`[SMTP] Received message from ${envelope.mailFrom} for ${envelope.rcptTo.join(', ')}`);

                        const result = await this.emailService.sendRaw(envelope, buffer);

                        if (result.success) {
                            console.log(`[SMTP] Relayed successfully. ID: ${result.id}`);
                            callback(); // 250 OK
                        } else {
                            // Collect errors
                            const errors = result.results.filter(r => !r.success).map(r => r.error?.message).join('; ');
                            console.error(`[SMTP] Delivery failed: ${errors}`);
                            callback(new Error(`Delivery failed: ${errors}`));
                        }
                    } catch (err) {
                        console.error('[SMTP] Processing error:', err);
                        callback(new Error('Internal processing error'));
                    }
                });
            }
        });

        this.server.on('error', (err) => {
            console.error('[SMTP Server Error]', err);
        });
    }

    start() {
        this.server.listen(this.port, () => {
             // Handled in server.js logging usually, but good to have here
        });
    }

    stop() {
        this.server.close();
    }
}

module.exports = LocalSMTPServer;
