# Advanced Configuration Guide

## 1. Co-existing with Other Email Providers

Yes, you can absolutely use this direct SMTP server alongside other providers (like Google Workspace, Outlook, or Amazon SES) for the same domain.

### How it works
Email authentication (SPF, DKIM, DMARC) works on an **additive** basis. You simply authorize *multiple* sources to send email for your domain.

### Step-by-Step

1.  **Update SPF Record**:
    Do not create a second SPF record! Instead, **merge** your new server's IP into your existing record.

    **Current (Example)**:
    `v=spf1 include:_spf.google.com ~all`

    **Updated (Example)**:
    `v=spf1 include:_spf.google.com ip4:203.0.113.10 ip6:2001:db8::1 ~all`

2.  **DKIM**:
    DKIM uses "selectors" to namespace keys. As long as you use a unique selector, you won't conflict.
    -   Google might use: `google._domainkey.yourdomain.com`
    -   You can use: `default._domainkey.yourdomain.com` (or `mailer`, `api`, etc.)

    Just ensure your `DKIM_SELECTOR` in `.env` matches the record you publish in DNS.

---

## 2. Sending from Root Domain (without changing A records)

You **do not** need your root domain's A/AAAA records to point to the mail server to send mail as `@yourdomain.com`.

### The Concept
-   **Web Traffic**: `yourdomain.com` -> Points to Vercel/Netlify/Other (Web Server IP)
-   **Mail Traffic**: `mailer.yourdomain.com` -> Points to Your VPS (Mail Server IP)
-   **From Address**: `noreply@yourdomain.com`

### Configuration Steps

#### 1. Give your mail server a hostname
Decide on a name for this server, e.g., `mailer.yourdomain.com` (or `smtp`, `sender`, etc.).

#### 2. Create DNS "A" Record for the Hostname
Point this subdomain to your mail server's IP.
-   **Type**: A
-   **Name**: `mailer`
-   **Value**: `203.0.113.10` (Your Server IP)

#### 3. Set PTR Record (Reverse DNS)
This is critical for IPv6 (and important for IPv4). The PTR record for your **IP Address** must match the **hostname** you invoked in step 2.
-   **IP**: `203.0.113.10`
-   **PTR Value**: `mailer.yourdomain.com`

#### 4. Update the Server Config
Tell the mail server to identify itself as `mailer.yourdomain.com` during the SMTP handshake (HELO/EHLO), instead of `yourdomain.com`.

**In `.env`**:
```env
# The domain used in the FROM address (e.g., email@yourdomain.com)
MAIL_DOMAIN=yourdomain.com

# The hostname of THIS server (matches PTR record)
# Note: You might need to update lib/email-service.js to use this if it differs from MAIL_DOMAIN
# Currently, node-smtp uses MAIL_DOMAIN for HELO.
```

5.  **Set `MAIL_HOSTNAME`**:
    Uncomment and set `MAIL_HOSTNAME` in your `.env` to `mailer.yourdomain.com`.

### Summary Checklist
- [ ] **A Record**: `mailer.yourdomain.com` -> `YOUR_IP`
- [ ] **PTR Record**: `YOUR_IP` -> `mailer.yourdomain.com`
- [ ] **SPF**: `yourdomain.com` TXT -> `v=spf1 ip4:YOUR_IP ...`
- [ ] **DKIM**: `default._domainkey.yourdomain.com` TXT -> `v=DKIM1...`
