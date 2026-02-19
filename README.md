# 📧 Direct SMTP Email API

A self-hosted email API server that sends emails directly to recipient mail servers using DKIM signing. No third-party email service required.

[![License: ISC](https://img.shields.io/badge/License-ISC-blue.svg)](https://opensource.org/licenses/ISC)
[![Node.js](https://img.shields.io/badge/Node.js-20.x+-green.svg)](https://nodejs.org/)

## ✨ Features

- **Direct SMTP Delivery** - Send emails directly to recipient mail servers (MX lookup)
- **One-Click Unsubscribe** - Automatic support for RFC 8058 (List-Unsubscribe-Post)
- **DKIM Signing** - Cryptographic signatures for email authenticity
- **Connection Pooling** - Efficient connection reuse with rate limiting (configurable)
- **IPv4 & IPv6 Support** - Use either or both with automatic failover
- **IP Failover** - Automatically retries with fallback IP on network errors
- **API Key Authentication** - Secure Bearer token authentication
- **Resend-Compatible API** - Easy migration from Resend or similar services
- **Batch Sending** - Send up to 100 emails per batch request

## 🚀 Quick Start

### 1. Install Dependencies

```bash
npm install
```

### 2. Generate DKIM Keys

```bash
npm run keys
```

This creates:
- `keys/private.pem` - Keep secret!
- `keys/public.pem` - For reference
- `records/dns.txt` - DNS records to configure

### 3. Generate SSL Certificates (Optional)
For HTTPS support during development:

```bash
node scripts/generate-ssl.js
```

### 4. Configure DNS Records

Add the DNS records from `records/dns.txt` to your domain:
- **SPF** - Authorizes your IP to send email
- **DKIM** - Public key for signature verification
- **DMARC** - Policy for handling failures

### 4. Configure Environment

```bash
cp .env.example .env
```

Edit `.env` with your settings:

```env
# Network Configuration
# ⚠️  For Cloud VMs (AWS, GCP, etc.):
# Leave MAIL_IPV4/MAIL_IPV6 empty to use the system default route.
# Setting a Public IP that is not local to the instance will cause bind errors.
MAIL_IPV4=""
MAIL_IPV6=""
MAIL_IP_PREFERENCE=auto

# Domain settings
MAIL_DOMAIN=yourdomain.com
DKIM_SELECTOR=default
MAIL_FROM=noreply@yourdomain.com

# API configuration
API_PORT=3000
API_KEY=msk_your_secret_key_here  # Must start with msk_
```

### 5. Start the Server

```bash
npm start
```

```
════════════════════════════════════════════════════════════
  📧 DIRECT SMTP EMAIL API SERVER
════════════════════════════════════════════════════════════
  🌐 Server:   http://localhost:3000
────────────────────────────────────────────────────────────
  Endpoints:
    POST /emails       - Send email
    POST /emails/batch - Batch send emails
    POST /verify       - Verify email existence
    GET  /health       - Health check
────────────────────────────────────────────────────────────
  Network:
    Primary IP:        2001:db8::1
    IP Preference:     auto
    Failover:          ENABLED
    Fallback IP:       203.0.113.10
────────────────────────────────────────────────────────────
  Connection Pooling:  ENABLED
    Max connections:   5 per MX host
    Max messages:      100 per connection
    Rate limit:        10 msgs/1000ms
════════════════════════════════════════════════════════════

✅ Service is healthy and ready
```

## 📖 API Usage

### Send an Email

```bash
curl -X POST http://localhost:3000/emails \
  -H "Authorization: Bearer msk_your_api_key" \
  -H "Content-Type: application/json" \
  -d '{
    "from": "sender@yourdomain.com",
    "to": ["recipient@example.com"],
    "subject": "Hello!",
    "html": "<h1>Hello World</h1><p>This email was sent directly.</p>"
  }'
```

### Response

```json
{
  "id": "<message-id@domain.com>",
  "object": "email",
  "to": ["recipient@example.com"],
  "from": "sender@yourdomain.com",
  "created_at": "2024-02-09T12:00:00.000Z"
}
```

### Health Check

```bash
curl http://localhost:3000/health
```

### Verify Email Address

Check if an email address exists and analyze its type (Syntax, DNS, SMTP, Role, Disposable).

```bash
curl -X POST http://localhost:3000/verify \
  -H "Authorization: Bearer msk_your_api_key" \
  -H "Content-Type: application/json" \
  -d '{"email": "support@mailinator.com"}'
```

#### Response

```json
{
  "data": {
    "email": "support@mailinator.com",
    "isValid": true,  // Technical validity checks only
    "checks": {
      "syntax": true,
      "domain": true,
      "mailbox": true,
      "isDisposable": true,        // WARNING: Disposable domain!
      "isRoleAccount": true,       // WARNING: Role based (support@...)!
      "isFreeProvider": false
    },
    "details": [
      "Disposable email domain detected",
      "Role-based account detected"
    ]
  }
}
```

The validation checks for:
1.  **Syntax**: RegEx validation
2.  **Domain (MX)**: DNS resolution
3.  **Disposable**: Checks against known temp-mail domains (e.g. mailinator, temp-mail)
4.  **Role Account**: Checks for admin, support, sales, etc.
5.  **Free Provider**: Checks for free domains (gmail, yahoo, etc.)
6.  **Mailbox Existence**: SMTP handshake (RCPT TO) check

## 📁 Project Structure

```
node-smtp/
├── server.js              # API server
├── lib/
│   └── email-service.js   # Core email service
├── scripts/
│   ├── generate-keys.js   # DKIM key generator
│   └── test-api.js        # API test script
├── keys/                  # DKIM keys (gitignored)
│   ├── private.pem
│   └── public.pem
├── records/               # DNS records
│   └── dns.txt
├── docs/
│   └── API.md             # Full API documentation
├── .env                   # Configuration (gitignored)
├── .env.example           # Configuration template
└── package.json
```

## 📚 Documentation

- **[API Reference](docs/API.md)** - Complete API documentation with examples
- **[Production Guide](docs/PRODUCTION.md)** - Ubuntu deployment instructions
- **[.env.example](.env.example)** - All configuration options with explanations

## 🔧 Configuration

| Variable | Required | Description |
|----------|----------|-------------|
| `MAIL_IPV4` | No | Public IPv4 to bind to. **Leave empty** for cloud VMs (AWS/GCP) to use system default. |
| `MAIL_IPV6` | No | Public IPv6 to bind to. **Leave empty** for cloud VMs. |
| `MAIL_IP_PREFERENCE` | No | Preference: `auto`, `ipv4`, `ipv6` (default: `auto`). Only if IPs are set. |
| `MAIL_DOMAIN` | Yes | Your sending domain |
| `MAIL_HOSTNAME` | No | Server hostname (HELO) - matches PTR |
| `DKIM_SELECTOR` | Yes | DKIM selector (e.g., `default`) |
| `MAIL_FROM` | Yes | Default sender address |
| `API_PORT` | No | Server port (default: 3000) |
| `API_KEY` | Yes | API key (must start with `msk_`) |

### Connection Pool Options

| Variable | Default | Description |
|----------|---------|-------------|
| `POOL_ENABLED` | `true` | Enable/disable connection pooling |
| `POOL_MAX_CONNECTIONS` | 5 | Max connections per MX host |
| `POOL_MAX_MESSAGES` | 100 | Messages per connection |
| `POOL_RATE_LIMIT` | 10 | Max messages per second |

### Security Configuration

| Variable | Default | Description |
|----------|---------|-------------|
| `SSL_ENABLED` | `false` | Enable HTTPS server |
| `SSL_KEY_PATH` | `keys/key.pem` | Path to SSL private key |
| `SSL_CERT_PATH` | `keys/cert.pem` | Path to SSL certificate |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | `false` | Reject invalid certs from MX hosts |

## 🧪 Testing

```bash
# Test the API endpoints
npm run test-api

# Test with actual email sending
npm run test-send
```

## 🔐 Security

1. **API Key** - Keep your `msk_` API key secret
2. **DKIM Keys** - Never commit `keys/private.pem` to version control
3. **HTTPS** - Use a reverse proxy with SSL for production
4. **Firewall** - Restrict access to trusted sources

## 📝 License

ISC
