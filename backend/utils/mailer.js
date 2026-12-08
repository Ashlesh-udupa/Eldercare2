const nodemailer = require('nodemailer');

/**
 * Reads SMTP configuration from environment variables only.
 * Never hardcodes email addresses, usernames, or passwords.
 */
function getSmtpConfig() {
  const host = (process.env.SMTP_HOST || '').trim();
  const portRaw = (process.env.SMTP_PORT || '587').trim();
  const port = Number(portRaw);
  const secureEnv = (process.env.SMTP_SECURE || '').trim().toLowerCase();
  if (secureEnv && secureEnv !== 'true' && secureEnv !== 'false') {
    return null;
  }
  const secure = secureEnv ? secureEnv === 'true' : port === 465;
  const user = (process.env.SMTP_USER || '').trim();
  const pass = process.env.SMTP_PASS || '';
  const from = (process.env.SMTP_FROM || user).trim();

  const validHost = Boolean(host && !/\s/.test(host));
  const validPort = Number.isInteger(port) && port >= 1 && port <= 65535;
  const validFrom = Boolean(from && /^([^@\s]+@[^@\s]+\.[^@\s]+|[^<>]*<[^@\s]+@[^@\s]+\.[^@\s]+>)$/.test(from));

  if (!validHost || !validPort || !user || !pass || !validFrom) {
    return null;
  }

  return { host, port, secure, user, pass, from };
}

function isSmtpConfigured() {
  return Boolean(getSmtpConfig());
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[ch]);
}

/**
 * Sends a password reset email with a single-use link.
 * Never logs tokens, credentials, or email body secrets.
 */
async function sendPasswordResetEmail({ toEmail, recipientName, resetUrl, expiresMinutes = 15 }) {
  const config = getSmtpConfig();
  if (!config) {
    const err = new Error('SMTP is not configured.');
    err.code = 'SMTP_NOT_CONFIGURED';
    throw err;
  }

  const transportOptions = {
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
  };

  if (process.env.NODE_ENV === 'test' && (config.host === '127.0.0.1' || config.host === 'localhost')) {
    transportOptions.ignoreTLS = true;
  }

  const transporter = nodemailer.createTransport(transportOptions);
  const safeName = recipientName ? escapeHtml(recipientName) : 'Team Member';
  const plainName = recipientName || 'Team Member';

  const text = [
    `Hello ${plainName},`,
    '',
    'We received a request to reset the password for your ELDERCARE account.',
    `Use the single-use link below within ${expiresMinutes} minutes to set a new password:`,
    '',
    resetUrl,
    '',
    'If you did not request a password reset, you can safely ignore this email.',
    'Your existing password will remain unchanged.'
  ].join('\n');

  const html = `
    <div style="font-family:Inter,Arial,sans-serif;color:#16302d;max-width:540px;margin:0 auto;padding:24px;border:1px solid #d5e6e3;border-radius:12px;background:#ffffff;">
      <div style="font-weight:800;font-size:18px;color:#0b3d3a;margin-bottom:12px;">ELDERCARE — Password Reset</div>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Hello ${safeName},</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;">
        We received a request to reset your ELDERCARE account password. This link is valid for
        <strong>${Number(expiresMinutes)} minutes</strong> and can only be used once.
      </p>
      <p style="margin:0 0 20px;">
        <a href="${escapeHtml(resetUrl)}" style="display:inline-block;background:#0f6e66;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 20px;border-radius:8px;">
          Reset Password
        </a>
      </p>
      <p style="margin:0 0 8px;font-size:12px;color:#5c7370;">If the button does not work, copy and paste this link into your browser:</p>
      <p style="margin:0 0 18px;font-size:12px;word-break:break-all;color:#0f6e66;">${escapeHtml(resetUrl)}</p>
      <p style="margin:0;font-size:12px;color:#5c7370;">
        If you did not request this reset, you can safely ignore this message. Your password will not be changed.
      </p>
    </div>
  `;

  await transporter.sendMail({
    from: config.from,
    to: toEmail,
    subject: 'ELDERCARE — Reset Your Password',
    text,
    html
  });
}

module.exports = {
  getSmtpConfig,
  isSmtpConfigured,
  sendPasswordResetEmail
};

