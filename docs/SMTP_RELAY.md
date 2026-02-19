# SMTP Relay & Incoming Connection Settings

The server can operate as a full SMTP server capable of accepting messages via the standard SMTP protocol (Port 2525 by default). This allows you to configure existing applications (like Nodemailer clients, Postfix, Exim, etc.) to use this server as their outbound relay.

## 📩 How It Works

1.  Your application connects to this server on the configured **SMTP Port** (e.g., 2525).
2.  It authenticates using the **SMTP User** and **Password** (or API Key).
3.  It sends an email via standard SMTP commands.
4.  This server receives the email and:
    *   **Direct Mode**: Resolves the recipient's MX records and delivers it directly.
    *   **Relay Mode**: Relays it through another upstream SMTP server (e.g., AWS SES) if `SMTP_HOST` is configured.

## ⚙️ Configuration

Add the following to your `.env` file:

```bash
# Incoming SMTP Server Config
INCOMING_SMTP_PORT="2525"       # Port to listen on (default: 2525)
INCOMING_SMTP_USER="api"        # Username for clients to authenticate
INCOMING_SMTP_PASS="your_pass"  # Password (defaults to API_KEY if empty)
```

## 🔌 Connecting Your Application

Update your application's SMTP settings to point to this server.

### Example: Nodemailer Client

If you have an existing NodeJS app using Nodemailer + AWS SES, simply change the transport configuration:

**Before (Direct to SES):**
```javascript
const transporter = nodemailer.createTransport({
    host: 'email-smtp.us-east-1.amazonaws.com',
    port: 587,
    auth: {
        user: 'AKIA...',
        pass: 'AuTn...'
    }
});
```

**After (Relay to this Server):**
```javascript
const transporter = nodemailer.createTransport({
    host: 'localhost',         // Address of your running node-smtp server
    port: 2525,                // Matches INCOMING_SMTP_PORT
    secure: false,             // Use false for STARTTLS/Plain
    auth: {
        user: 'api',           // Matches INCOMING_SMTP_USER
        pass: 'msk_...'        // Your INCOMING_SMTP_PASS (or API_KEY)
    }
});
```

### Example: Postfix Relay

Add to `/etc/postfix/main.cf`:

```ini
relayhost = [127.0.0.1]:2525
smtp_sasl_auth_enable = yes
smtp_sasl_password_maps = static:api:your_api_key
smtp_sasl_security_options = noanonymous
```

## 🌐 DNS Requirements

If you are connecting to this server over the public internet (not localhost), you need:

1.  **A Record**: Point a subdomain (e.g., `smtp.yourdomain.com`) to your server's public IP.
2.  **Firewall Rules**: Open the `INCOMING_SMTP_PORT` (e.g., 2525) in your firewall/security groups.

Run `npm run keys` to see suggested DNS records.
