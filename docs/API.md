# 📧 Direct SMTP Email API Reference

Complete API documentation for the Direct SMTP Email API server.

## Table of Contents

- [Authentication](#authentication)
- [Endpoints](#endpoints)
  - [POST /emails](#post-emails---send-email)
  - [POST /emails/batch](#post-emailsbatch---batch-send)
  - [POST /verify](#post-verify---verify-email)
  - [GET /health](#get-health---health-check)
- [Configuration](#configuration)
- [JavaScript Client](#javascript-client)
- [Error Codes](#error-codes)
- [Examples](#examples)

---

## Authentication

All endpoints (except `/health`) require Bearer token authentication:

```http
Authorization: Bearer msk_your_api_key_here
```

**Important:** API keys must start with the `msk_` prefix.

---

## Endpoints

### POST `/emails` - Send Email

Send a single email to one or more recipients.

#### Request Body

| Field      | Type             | Required | Description                            |
|------------|------------------|----------|----------------------------------------|
| `from`     | string           | Yes*     | Sender email (e.g., `"Name <email@domain.com>"`) |
| `to`       | string \| string[] | Yes    | Recipient email(s). Max 50 total.      |
| `subject`  | string           | Yes      | Email subject line                     |
| `html`     | string           | Yes**    | HTML content of the email              |
| `text`     | string           | Yes**    | Plain text content                     |
| `cc`       | string \| string[] | No     | CC recipients                          |
| `bcc`      | string \| string[] | No     | BCC recipients                         |
| `reply_to` | string \| string[] | No     | Reply-to address(es)                   |
| `headers`  | object           | No       | Custom email headers                   |
| `attachments` | array         | No       | File attachments (see below)           |

\* `from` is optional if `MAIL_FROM` is set in environment  
\*\* Either `html` or `text` is required

#### Unsubscribe Headers (Google/Yahoo Requirement)

To support **One-Click Unsubscribe** (required for bulk senders), you can include the `List-Unsubscribe` header in the `headers` object.

- If you provide `List-Unsubscribe` (e.g., `<mailto:unsubscribe@domain.com>, <https://domain.com/unsubscribe>`), the server will **automatically** append the required `List-Unsubscribe-Post: List-Unsubscribe=One-Click` header for you.

#### Attachments Format


```json
{
  "attachments": [
    {
      "filename": "document.pdf",
      "content": "base64-encoded-content"
    },
    {
      "filename": "image.png",
      "path": "/path/to/file.png"
    }
  ]
}
```

#### Example Request

```bash
curl -X POST http://localhost:3000/emails \
  -H "Authorization: Bearer msk_your_api_key" \
  -H "Content-Type: application/json" \
  -d '{
    "from": "Sender <sender@yourdomain.com>",
    "to": ["recipient@example.com"],
    "subject": "Hello from Direct SMTP!",
    "html": "<h1>Hello!</h1><p>This email was sent directly.</p>"
  }'
```

#### Success Response (200 OK)

```json
{
  "id": "<message-id@domain.com>",
  "object": "email",
  "to": ["recipient@example.com"],
  "from": "Sender <sender@yourdomain.com>",
  "created_at": "2024-02-09T12:00:00.000Z",
  "_meta": {
    "request_id": "abc123...",
    "response_time_ms": 1234,
    "summary": {
      "total": 1,
      "successful": 1,
      "failed": 0
    }
  }
}
```

#### Error Response (422 Validation Error)

```json
{
  "statusCode": 422,
  "message": "Validation failed",
  "name": "validation_error",
  "errors": [
    { "field": "to", "message": "to is required" }
  ]
}
```

#### Example: One-Click Unsubscribe

```bash
curl -X POST http://localhost:3000/emails \
  -H "Authorization: Bearer msk_your_api_key" \
  -H "Content-Type: application/json" \
  -d '{
    "to": ["user@example.com"],
    "subject": "Newsletter",
    "html": "<p>Weekly news...</p>",
    "headers": {
      "List-Unsubscribe": "<mailto:unsub@domain.com>, <https://domain.com/unsub>"
    }
  }'
```
# The server will automatically add: "List-Unsubscribe-Post: List-Unsubscribe=One-Click"


---

### POST `/emails/batch` - Batch Send

Send multiple emails in a single request. Maximum 100 emails per batch.

#### Request Body

Array of email objects (same format as single email):

```json
[
  {
    "from": "sender@domain.com",
    "to": "recipient1@example.com",
    "subject": "Email 1",
    "text": "Content 1"
  },
  {
    "from": "sender@domain.com",
    "to": "recipient2@example.com",
    "subject": "Email 2",
    "text": "Content 2"
  }
]
```

#### Example Request

```bash
curl -X POST http://localhost:3000/emails/batch \
  -H "Authorization: Bearer msk_your_api_key" \
  -H "Content-Type: application/json" \
  -d '[
    {
      "from": "sender@domain.com",
      "to": "user1@example.com",
      "subject": "Welcome!",
      "html": "<p>Welcome email 1</p>"
    },
    {
      "from": "sender@domain.com",
      "to": "user2@example.com",
      "subject": "Welcome!",
      "html": "<p>Welcome email 2</p>"
    }
  ]'
```

#### Response

```json
{
  "data": [
    { "id": "<msg-id-1>", "success": true },
    { "id": "<msg-id-2>", "success": true }
  ],
  "_meta": {
    "request_id": "abc123...",
    "response_time_ms": 5000,
    "total": 2,
    "successful": 2,
    "failed": 0
  }
}
```
---

### POST `/verify` - Verify Email

Verify an email address using multiple checks: Syntax, DNS (MX), SMTP Handshake (Mailbox), Role Account, and Disposable Domain.

#### Request Body

| Field      | Type             | Required | Description                            |
|------------|------------------|----------|----------------------------------------|
| `email`    | string           | Yes      | The email address to verify            |

#### Example Request

```bash
curl -X POST http://localhost:3000/verify \
  -H "Authorization: Bearer msk_your_api_key" \
  -H "Content-Type: application/json" \
  -d '{
    "email": "support@mailinator.com"
  }'
```

#### Response (200 OK)

```json
{
  "data": {
    "email": "support@mailinator.com",
    "isValid": true,  // Technical validity (Syntax + Domain + Mailbox)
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
  },
  "_meta": {
    "request_id": "req_123...",
    "response_time_ms": 450
  }
}
```

> **Note:** The `isValid` field generally reflects technical validity (syntax + mx + mailbox existence). It does **not** automatically fail disposable or role-based emails, as those are policy decisions. You should inspect `checks.isDisposable` and `checks.isRoleAccount` to apply your own business logic.

---

### GET `/health` - Health Check

Check server and configuration status. **No authentication required.**

#### Example Request

```bash
curl http://localhost:3000/health
```

#### Response

```json
{
  "healthy": true,
  "issues": [],
  "config": {
    "domain": "yourdomain.com",
    "selector": "default",
    "hasDkim": true
  },
  "network": {
    "ipv4": "203.0.113.10",
    "ipv6": "2001:db8::1",
    "preference": "auto",
    "primaryIp": "2001:db8::1",
    "failoverEnabled": true,
    "ipOrder": ["2001:db8::1", "203.0.113.10"]
  },
  "pool": {
    "enabled": true,
    "maxConnections": 5,
    "maxMessages": 100,
    "rateLimit": "10 msgs/1000ms",
    "activePools": 2
  },
  "stats": {
    "connectionsCached": 150,
    "connectionsCreated": 5,
    "messagesPooled": 200,
    "failovers": 0,
    "activePools": 2,
    "pooledHosts": ["gmail-smtp-in.l.google.com", "mx.example.com"]
  }
}
```

---

## Configuration

### Environment Variables

| Variable           | Required | Description                                    |
|--------------------|----------|------------------------------------------------|
| `MAIL_IPV4`        | One of*  | Public IPv4 (Leave empty for cloud VMs to use default route)   |
| `MAIL_IPV6`        | One of*  | Public IPv6 (Leave empty for cloud VMs)                        |
| `MAIL_IP_PREFERENCE` | No     | IP preference: `auto`, `ipv4`, `ipv6` (default: `auto`) |
| `MAIL_DOMAIN`      | Yes      | Your email domain (for HELO and DKIM)          |
| `MAIL_HOSTNAME`    | No       | Server hostname (HELO) - matches PTR           |
| `DKIM_SELECTOR`    | Yes      | DKIM selector (e.g., `default`)                |
| `MAIL_FROM`        | No       | Default sender address                         |
| `API_PORT`         | No       | API server port (default: 3000)                |
| `API_KEY`          | **Yes**  | API key for authentication (must start with `msk_`) |

\* At least one of `MAIL_IPV4` or `MAIL_IPV6` is required. If both are set, failover is enabled.

### Connection Pool Settings

| Variable               | Default | Description                          |
|-----------------------|---------|--------------------------------------|
| `POOL_ENABLED`         | `true`  | Enable/disable connection pooling    |
| `POOL_MAX_CONNECTIONS` | 5       | Max connections per MX host          |
| `POOL_MAX_MESSAGES`    | 100     | Messages per connection              |
| `POOL_RATE_DELTA`      | 1000    | Rate limit window (ms)               |
| `POOL_RATE_LIMIT`      | 10      | Max messages per rate window         |
| `POOL_IDLE_TIMEOUT`    | 30000   | Idle connection timeout (ms)         |

### Example `.env`

```env
# Network (at least one required, both enables failover)
MAIL_IPV4=203.0.113.10
MAIL_IPV6=2001:db8::1
MAIL_IP_PREFERENCE=auto

# Domain Configuration
MAIL_DOMAIN=yourdomain.com
DKIM_SELECTOR=default
MAIL_FROM=noreply@yourdomain.com

# API Configuration
API_PORT=3000
API_KEY=msk_your_secret_api_key_here

# Connection Pooling
POOL_ENABLED=true
```

---

## JavaScript Client

```javascript
class DirectSMTP {
  constructor(apiKey, baseUrl = 'http://localhost:3000') {
    this.apiKey = apiKey;
    this.baseUrl = baseUrl;
  }

  emails = {
    send: async (payload) => {
      const response = await fetch(`${this.baseUrl}/emails`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });
      
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message);
      }
      
      return response.json();
    },

    batch: async (emails) => {
      const response = await fetch(`${this.baseUrl}/emails/batch`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(emails)
      });
      
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message);
      }
      
      return response.json();
    }
  };

  async health() {
    const response = await fetch(`${this.baseUrl}/health`);
    return response.json();
  }
}

// Usage:
const client = new DirectSMTP('msk_your_api_key');

// Send single email
await client.emails.send({
  from: 'sender@yourdomain.com',
  to: ['recipient@example.com'],
  subject: 'Hello!',
  html: '<p>Hello from Direct SMTP!</p>'
});

// Send batch
await client.emails.batch([
  { from: 'sender@domain.com', to: 'user1@example.com', subject: 'Hi', text: 'Hello 1' },
  { from: 'sender@domain.com', to: 'user2@example.com', subject: 'Hi', text: 'Hello 2' }
]);
```

---

## Error Codes

| Status | Name                    | Description                          |
|--------|-------------------------|--------------------------------------|
| 200    | -                       | Success                              |
| 401    | `missing_api_key`       | Authorization header missing         |
| 403    | `invalid_api_key_format`| API key doesn't start with `msk_`    |
| 403    | `invalid_api_key`       | API key is invalid                   |
| 422    | `validation_error`      | Request validation failed            |
| 500    | `delivery_failed`       | Email delivery failed                |
| 500    | `internal_error`        | Internal server error                |
| 501    | `not_implemented`       | Feature not implemented              |

---

## Examples

### Node.js with Fetch

```javascript
const response = await fetch('http://localhost:3000/emails', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer msk_your_api_key',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    from: 'sender@yourdomain.com',
    to: 'recipient@example.com',
    subject: 'Test Email',
    html: '<h1>Hello!</h1>'
  })
});

const result = await response.json();
console.log('Email sent:', result.id);
```

### cURL - With Attachment

```bash
curl -X POST http://localhost:3000/emails \
  -H "Authorization: Bearer msk_your_api_key" \
  -H "Content-Type: application/json" \
  -d '{
    "from": "sender@domain.com",
    "to": "recipient@example.com",
    "subject": "Document Attached",
    "text": "Please find the document attached.",
    "attachments": [
      {
        "filename": "report.pdf",
        "content": "JVBERi0xLjQKJeLjz9MKMyAwIG9iago8PC9..."
      }
    ]
  }'
```

### cURL - Multiple Recipients

```bash
curl -X POST http://localhost:3000/emails \
  -H "Authorization: Bearer msk_your_api_key" \
  -H "Content-Type: application/json" \
  -d '{
    "from": "team@domain.com",
    "to": ["user1@example.com", "user2@example.com"],
    "cc": "manager@example.com",
    "subject": "Team Update",
    "html": "<h1>Weekly Update</h1><p>Here is our progress...</p>"
  }'
```

---

## Project Structure

```
node-smtp/
├── server.js              # Main API server
├── lib/
│   └── email-service.js   # Core email service with pooling
├── scripts/
│   ├── generate-keys.js   # DKIM key generator
│   └── test-api.js        # API test script
├── keys/                  # DKIM keys (gitignored)
│   ├── private.pem
│   └── public.pem
├── records/               # Generated DNS records
│   └── dns.txt
├── docs/
│   └── API.md             # This documentation
├── .env                   # Configuration (gitignored)
├── .env.example           # Configuration template
├── README.md              # Quick start guide
└── package.json
```

---

## Security Considerations

1. **API Key**: Keep your API key secret. Always use environment variables.
2. **DKIM Keys**: Never commit `keys/private.pem` to version control.
3. **Firewall**: If exposed publicly, use HTTPS via a reverse proxy.
4. **Rate Limiting**: Built-in connection pooling includes rate limiting.
5. **IP Binding**: Ensure your configured IP matches SPF records.

---

## License

ISC
