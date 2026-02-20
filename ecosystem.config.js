// Load environment variables for watch paths
try { process.loadEnvFile(); } catch (e) { /* ignore if no .env */ }

module.exports = {
  apps: [{
    name: "email-api",
    script: "./server.js",
    instances: 1,
    autorestart: true,
    // Watch code
    watch: ['.'],
    ignore_watch: ['node_modules', 'logs', 'records', 'keys'],
    max_memory_restart: '500M',
    env: {
      NODE_ENV: "production",
    },
    log_date_format: "YYYY-MM-DD HH:mm:ss Z",
    error_file: "./logs/err.log",
    out_file: "./logs/out.log",
    merge_logs: true,
    time: true
  }]
}
