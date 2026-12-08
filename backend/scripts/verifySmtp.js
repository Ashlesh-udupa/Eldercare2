const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const nodemailer = require('nodemailer');
const { pool, testConnection } = require('../database/db');
const { getSmtpConfig } = require('../utils/mailer');

async function main() {
  console.log('====================================================');
  console.log('       ELDERCARE EMAIL & SMTP CONFIGURATION CHECK   ');
  console.log('====================================================\n');

  // 1. Inspect registered emails in database
  console.log('1. Database Registered Accounts:');
  try {
    await testConnection();
    const [users] = await pool.query('SELECT user_id, name, email, mobile_number, role, status FROM users ORDER BY user_id ASC');
    if (!users || users.length === 0) {
      console.log('   (No users found in database)');
    } else {
      users.forEach(u => {
        console.log(`   - ID #${u.user_id}: ${u.name} <${u.email}> [Role: ${u.role}, Status: ${u.status}]`);
      });
    }
  } catch (dbErr) {
    console.error('   [!] Error querying users from database:', dbErr.message);
  }

  console.log('\n2. Server SMTP Configuration (from backend/.env):');
  const host = (process.env.SMTP_HOST || '').trim();
  const port = (process.env.SMTP_PORT || '587').trim();
  const secure = (process.env.SMTP_SECURE || 'false').trim();
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  const from = (process.env.SMTP_FROM || '').trim();
  const appBaseUrl = (process.env.APP_BASE_URL || '').trim();

  console.log(`   - SMTP_HOST:    ${host || '(not set)'}`);
  console.log(`   - SMTP_PORT:    ${port}`);
  console.log(`   - SMTP_SECURE:  ${secure}`);
  console.log(`   - SMTP_USER:    ${user || '(not set)'}`);
  console.log(`   - SMTP_PASS:    ${pass ? '•••••••••••••••• (set)' : '(not set - required for authentication)'}`);
  console.log(`   - SMTP_FROM:    ${from || '(not set)'}`);
  console.log(`   - APP_BASE_URL: ${appBaseUrl || 'http://localhost:10000 (default fallback)'}`);

  const config = getSmtpConfig();

  if (!config) {
    console.log('\n[!] Status: SMTP is INCOMPLETE.');
    console.log('\nTo complete Gmail configuration:');
    console.log('1. Open your Google Account (for ' + (user || 'your account') + ') -> Security (https://myaccount.google.com/security)');
    console.log('2. Ensure "2-Step Verification" is ON.');
    console.log('3. Search for "App passwords" (https://myaccount.google.com/apppasswords).');
    console.log('4. Create an App password named "ELDERCARE" and copy the 16-character code.');
    console.log('5. Paste the code into backend/.env as:');
    console.log('      SMTP_PASS=your16charapppassword');
    console.log('6. Re-run this check with:');
    console.log('      node backend/scripts/verifySmtp.js');
    process.exit(0);
  }

  console.log('\n3. Testing SMTP Connection Handshake...');
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: {
      user: config.user,
      pass: config.pass
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000
  });

  try {
    await transporter.verify();
    console.log('\x1b[32m✔ SUCCESS: SMTP server handshake & authentication succeeded!\x1b[0m');
    console.log(`   Connected to ${config.host}:${config.port} as ${config.user}`);

    if (process.argv.includes('--send')) {
      console.log(`\n4. Sending test email to ${config.user}...`);
      const info = await transporter.sendMail({
        from: config.from,
        to: config.user,
        subject: 'ELDERCARE — SMTP Verification Test',
        text: 'This is a test email confirming that your ELDERCARE SMTP email delivery is correctly configured.',
        html: '<div style="font-family:sans-serif;padding:16px;border:1px solid #d5e6e3;border-radius:8px;"><h3>ELDERCARE SMTP Test</h3><p>Your email delivery configuration is working correctly!</p></div>'
      });
      console.log('\x1b[32m✔ Email delivered successfully!\x1b[0m Message ID:', info.messageId);
    } else {
      console.log('\n(Tip: Run with --send to dispatch a test email: node backend/scripts/verifySmtp.js --send)');
    }
  } catch (verifyErr) {
    console.error('\x1b[31m✘ SMTP Connection Failed:\x1b[0m', verifyErr.message);
    if (verifyErr.code === 'EAUTH') {
      console.error('\nAuthentication failed. For Gmail, make sure you are using a 16-character App Password (not your normal Google account password).');
    }
  }

  process.exit(0);
}

main().catch(err => {
  console.error('Unexpected error:', err);
  process.exit(1);
});

